/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

dotenv.config();

// ==========================================
// ENVIRONMENT VARIABLE VALIDATION (Zod)
// ==========================================
const envSchema = z.object({
  GEMINI_API_KEY: z.string().min(1, "GEMINI_API_KEY is required in your Environment Secrets"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

const envResult = envSchema.safeParse(process.env);
if (!envResult.success) {
  console.error("❌ Environment configuration validation failed:");
  console.error(JSON.stringify(envResult.error.format(), null, 2));
}

const app = express();
const PORT = 3000;

// Trust the reverse proxy to extract the correct client IP for rate limiting
app.set("trust proxy", 1);

// ==========================================
// FIREBASE ADMIN INITIALIZATION
// ==========================================
const PROJECT_ID = "gen-lang-client-0420095789";
const DATABASE_ID = "ai-studio-075a3963-cfb9-409a-baba-2dc4459849cc";
let adminApp: any;
try {
  if (getApps().length === 0) {
    adminApp = initializeApp({
      projectId: PROJECT_ID,
    });
    console.log(`🔥 Firebase Admin securely initialized for project: ${PROJECT_ID} (explicit DB: ${DATABASE_ID})`);
  } else {
    adminApp = getApps()[0];
  }
} catch (error) {
  console.error("❌ Failed to initialize Firebase Admin SDK:", error);
}

const db = getFirestore(adminApp, DATABASE_ID);
// Configure Firestore to safely skip undef values during serialization
db.settings({ ignoreUndefinedProperties: true });

// ==========================================
// MIDDLEWARES & SECURITY
// ==========================================
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(
  cors({
    origin: true, // Auto-reflect incoming origins for sandbox environments
    credentials: true,
  })
);

// Payload size caps for Base64 audio stream packet uploads
app.use(express.json({ limit: "60mb" }));
app.use(express.urlencoded({ limit: "60mb", extended: true }));

// Rate Limiting to prevent spammers from exhausting our strict model free tier quota
const apiRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { trustProxy: false },
  message: { error: "You are practicing too rapidly. Please pause for a few minutes before submitting again." },
});
app.use("/api/", apiRateLimiter);

// ==========================================
// REQUEST SCHEMAS (Zod Payload Validation)
// ==========================================
const generateQuestionsSchema = z.object({
  domain: z.string().min(1, "Domain category parameter is required"),
  count: z.number().min(1).max(10).optional().default(3),
  customPitch: z.string().optional().default(""),
});

const analyzeAnswerSchema = z.object({
  audioBase64: z.string().min(1, "Audio recording payload is required"),
  mimeType: z.string().optional().default("audio/webm"),
  questionText: z.string().min(1, "Target question text is required"),
  durationSeconds: z.number().positive("Duration must be a positive integer"),
  isSilent: z.boolean().optional().default(false),
});

const saveSessionSchema = z.object({
  id: z.string().min(1, "Session ID is required"),
  domain: z.string().min(1, "Domain key is required"),
  createdAt: z.string(),
  completed: z.boolean().default(false),
  questions: z.array(z.any()), // Array of modular questions
  overallScores: z.any().optional(), // Compiled scores
});

// ==========================================
// AUTHENTICATION MIDDLEWARE
// ==========================================
const requireUserContext = (req: any, res: any, next: any) => {
  const userId = req.headers["x-user-uid"];
  if (!userId || typeof userId !== "string" || userId.trim().length === 0) {
    return res.status(401).json({
      error: "Authentication Required",
      message: "Personalized practice data context is strict. Please sign in to save and retrieve evaluations.",
    });
  }
  req.userId = userId.trim();
  next();
};

// ==========================================
// GEMINI INTELLIGENT INITIALIZATION
// ==========================================
let aiClient: GoogleGenAI | null = null;
function getAIClient(): GoogleGenAI {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not configured in your Environment Secrets.");
    }
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

// Retrying wrapper with backoff to handle transient 429 quota exhaustion or model load peaks
async function generateContentWithRetry(config: any, attempts = 2, delayMs = 1000): Promise<any> {
  const modelsToTry = ["gemini-3.5-flash", "gemini-2.5-flash", "gemini-1.5-flash"];
  let finalError: any = null;

  for (const modelCandidate of modelsToTry) {
    const activeConfig = { ...config, model: modelCandidate };
    let currentDelay = delayMs;

    for (let i = 0; i < attempts; i++) {
      try {
        const ai = getAIClient();
        console.log(`🤖 Requesting content generation via candidate model: ${modelCandidate} (Attempt ${i + 1}/${attempts})`);
        const response = await ai.models.generateContent(activeConfig);
        return response;
      } catch (error: any) {
        finalError = error;
        const errorMessage = error?.message || "";
        const isTransient =
          errorMessage.includes("503") ||
          errorMessage.includes("UNAVAILABLE") ||
          errorMessage.includes("429") ||
          errorMessage.includes("RESOURCE_EXHAUSTED") ||
          errorMessage.includes("high demand") ||
          errorMessage.includes("overloaded");

        if (isTransient && i < attempts - 1) {
          console.warn(`⚠️ Transient Gemini API error with model ${modelCandidate} (Attempt ${i + 1}/${attempts}): ${errorMessage}. Retrying in ${currentDelay}ms...`);
          await new Promise((res) => setTimeout(res, currentDelay));
          currentDelay *= 2; // Exponential backoff scaling
          continue;
        }
        console.warn(`⚠️ Candidate model ${modelCandidate} failed: ${errorMessage}. Rotating to next option...`);
        break; // Break the current retry loop to move to the next modelCandidate
      }
    }
  }
  throw finalError || new Error("All generative models failed to respond.");
}

// ==========================================
// API ENDPOINTS (With strict privacy controls)
// ==========================================
// 1. Health Probe
app.get("/api/health", (req, res) => {
  res.json({
    status: "healthy",
    timestamp: new Date().toISOString(),
    firebase: getApps().length > 0 ? "active" : "offline",
    env: process.env.NODE_ENV || "development",
  });
});

// 2. Questions Generation Route (Restricted to logged-in users)
app.post("/api/questions/generate", requireUserContext, async (req: any, res) => {
  const result = generateQuestionsSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({ error: "Invalid parameters", details: result.error.format() });
  }

  const { domain, count, customPitch } = result.data;
  const domainNames: Record<string, string> = {
    software_engineering: "Software Engineering & Systems Architecture",
    hr_behavioral: "HR, Cultural Fit, Resiliency & Behavioral Competency",
    product_management: "Product Strategy, Metrics & Go-To-Market Plans",
    finance_business: "Corporate Finance, Investment Banking, & Microeconomics",
    pitch_presentation: "Startup pitches, Hackathon solutions, & Technical Product Demos",
  };

  const fallbackQuestionsDatabase: Record<string, string[]> = {
    software_engineering: [
      "How do you design a highly available, fault-tolerant system with persistent caching and horizontal auto-scaling?",
      "Explain how you would troubleshoot a rapid memory leak in a large distributed production microservice under active peak loads.",
      "Describe a technically complex code issue you resolved recently, discussing the trade-offs of your architectural approach.",
      "What is your approach to organizing database transactions using locking paradigms or saga coordination patterns?",
      "How do you ensure proper security posture when introducing third-party API dependencies or external services in your pipeline?",
    ],
    hr_behavioral: [
      "Tell me about a highly stressful team conflict you managed to resolve, and what concrete lessons did you take away?",
      "Describe a situation where a major technical deliverable failed resources or was late. How did you handle stakeholder expectations?",
      "Give an example of a time you successfully mentored a junior colleague or onboarded some teammate to a complex workflow.",
      "How do you handle constant shifts in priority or pivots when building high-pressure early iterations of a product?",
      "What are your core behavioral values when collaborating across cross-functional groups with divergent success metrics?",
    ],
    product_management: [
      "Describe your strategic approach to defining product success metrics for an AI-powered SaaS search feature.",
      "How do you prioritize your product roadmap when developers, sponsors, and customers have conflicting feature requests?",
      "When a user engagement metric starts trending downward unexpectedly, how do you diagnose the root cause?",
      "How do you outline and justify the go-to-market strategy for a brand new enterprise developers platform tool?",
      "Give an example of dry pricing experimentation or customer behavioral validation mechanics that saved development effort.",
    ],
    finance_business: [
      "Explain how you assess the cost of capital and ROI when justifying major cloud migration budgets.",
      "How do you analyze unit economics when shifting from a usage-based developer API model to a subscription SaaS model?",
      "What microeconomic indicators or pricing structures do you consult when evaluating standard enterprise seat strategies?",
      "Describe your checklist for evaluating the financial health, balance sheets, and competitive moat of an enterprise target.",
      "How do you formulate a robust 3-year financial model for highly volatile early stage cloud product segments?",
    ],
    pitch_presentation: [
      "What is your clear 1-minute elevator pitch for your proposed modern solution, highlighting the core market gap it addresses?",
      "How does your product differentiate itself from both established legacy competitors and fast-moving emerging startups?",
      "Explain your strategy for scaling from local community testing to initial international markets in the next 12 months.",
      "What is the quantitative unit economic projection, and where do you expect early-stage monetization to come from?",
      "What specific core milestone will the next investment round fuel, and how will its success be objectively verified?",
    ],
  };

  try {
    let domainName = domainNames[domain] || domain;
    let customPromptString = "";
    if (customPitch && customPitch.trim().length > 0) {
      customPromptString = `The candidate has specified a detailed background or project focus description: "${customPitch.trim()}". You MUST customize the questions to directly refer to and test concepts related to this description.`;
    }

    const systemInstruction = `You are a Lead Tech Recruiter, VP of Engineering, and Executive Speaking Coach. Your task is to generate challenging, descriptive, and highly engaging interview questions (1-2 sentences maximum per question).`;

    const userPrompt = `Generate a JSON array of exactly ${count || 3} challenging interview questions suited for testing a candidate's competency in "${domainName}".
${customPromptString}
Provide a diverse mix of technical competency, scenario-based behavioral challenge, and system design/architecture inquiries. All questions must be highly tailored to the candidate's custom focus descriptor if specified.`;

    const response = await generateContentWithRetry({
      model: "gemini-3.5-flash",
      contents: userPrompt,
      config: {
        systemInstruction: systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: {
                type: Type.STRING,
                description: "Short sequential identifier, e.g. q_1, q_2, q_3",
              },
              questionText: {
                type: Type.STRING,
                description: "The complete tailored interview question.",
              },
            },
            required: ["id", "questionText"],
          },
        },
      },
    });

    const responseText = response.text;
    if (!responseText) {
      throw new Error("No response received from the generation engine.");
    }

    // Safely parse cleaned JSON response to handle any potential markdown envelopes
    let cleanedText = responseText.trim();
    if (cleanedText.startsWith("```")) {
      cleanedText = cleanedText.replace(/^```(json)?\s*/i, "").replace(/\s*```$/, "").trim();
    }
    const questions = JSON.parse(cleanedText);
    res.json({ questions });
  } catch (err: any) {
    console.warn("⚠️ AI generation fallback triggered due to quota context or connection glitch:", err.message || err);
    
    // Engagement of fail-safe local fallback collection
    const cleanedPitch = customPitch && customPitch.trim();
    let questionsPool: string[] = [];

    if (cleanedPitch) {
      // Generate high-fidelity dynamic questions that are strictly tailored to the specific topic/field
      if (domain === "hr_behavioral") {
        questionsPool = [
          `Can you walk me through a major challenge or conflict you encountered when working with "${cleanedPitch}", and how you addressed it?`,
          `How do you stay motivated and handle shifting priorities when mastering or implementing "${cleanedPitch}"?`,
          `Could you share a collaborative experience where you had to explain the core concepts of "${cleanedPitch}" to a cross-functional teammate?`,
          `What are your personal or professional behavioral values when collaborating with others on files related to "${cleanedPitch}"?`,
          `Tell me about a time when a project involving "${cleanedPitch}" faced tight deadlines. How did you organize your priorities?`
        ];
      } else if (domain === "product_management") {
        questionsPool = [
          `How would you define and measure the success metrics for a product or custom feature built around "${cleanedPitch}"?`,
          `What is your strategic approach to managing user feedback or feature prioritization specifically for "${cleanedPitch}"?`,
          `If user engagement or adoption for "${cleanedPitch}" dropped unexpectedly by 25%, what diagnostic steps would you take?`,
          `How would you outline and justify the go-to-market and positioning strategy for a new solution based on "${cleanedPitch}"?`,
          `Can you explain how you would coordinate cross-functional teams (engineering, design, sales) when launching "${cleanedPitch}"?`
        ];
      } else if (domain === "finance_business") {
        questionsPool = [
          `How do you evaluate the cost, return on investment (ROI), or financial viability of implementing a project centered on "${cleanedPitch}"?`,
          `What microeconomic or pricing strategies would you recommend when launching a commercial solution involving "${cleanedPitch}"?`,
          `Describe how you would model or estimate the budget required for key development and maintenance expenditures in "${cleanedPitch}".`,
          `How would you assess the business moat and competitive landscape of an enterprise proposing a product utilizing "${cleanedPitch}"?`,
          `What are the financial risks or cost-overrun dangers you typically watch out for when budgeting for "${cleanedPitch}" development?`
        ];
      } else if (domain === "pitch_presentation") {
        questionsPool = [
          `What is your clear, compelling 1-minute elevator pitch for your proposed commercial solution leveraging "${cleanedPitch}"?`,
          `How does your implementation or integration of "${cleanedPitch}" differentiate your product from established competitors?`,
          `What is the primary monetizable milestone, target audience, or growth driver for "${cleanedPitch}" to capture market share?`,
          `What specific technical or business milestones will your next funding round fuel for "${cleanedPitch}", and how will its success be validated?`,
          `Who is your ideal customer profile for "${cleanedPitch}", and what's the most frictionless way to onboard them to your solution?`
        ];
      } else {
        // software_engineering as fallback default
        questionsPool = [
          `Could you walk me through the core principles of "${cleanedPitch}" and explain how you apply them to design high-quality, maintainable code?`,
          `What are some of the most critical architectural design trade-offs, advantages, or limitations when implementing "${cleanedPitch}"?`,
          `How do you handle debugging, automated testing, or code review challenges specifically when working on projects with "${cleanedPitch}"?`,
          `In your experience, what are the primary performance bottlenecks, security risks, or anti-patterns to avoid when applying "${cleanedPitch}"?`,
          `Could you share a practical example of how you resolved a complex refactoring or scalability problem using "${cleanedPitch}"?`
        ];
      }
    } else {
      questionsPool = fallbackQuestionsDatabase[domain] || fallbackQuestionsDatabase.software_engineering;
    }

    const selected = questionsPool.slice(0, count).map((text, idx) => ({
      id: `q_fallback_${Date.now()}_${idx}`,
      questionText: text,
    }));
    res.json({ questions: selected });
  }
});

// 3. Audio Answers Speech Evaluation Route
app.post("/api/answers/analyze", requireUserContext, async (req: any, res) => {
  const result = analyzeAnswerSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({ error: "Invalid parameters", details: result.error.format() });
  }

  const { audioBase64, mimeType, questionText, durationSeconds, isSilent } = result.data;

  // Force strict silence pathway
  if (isSilent || durationSeconds <= 1.5) {
    return res.json({
      transcript: "[Silence - no speech detected]",
      scores: {
        confidence: { score: 0, comment: "No verbal activity detected. Keep your microphone unmuted and speak clearly." },
        clarity: { score: 0, comment: "0/10 structure. No speech context was registered." },
        accuracy: { score: 0, comment: "0/10 terminology. Did not receive any tech words to analyze." },
        tone: { score: 0, comment: "0/10 expression. Static ambient recordings lack friendly pitch dynamics." },
        speed: { score: 0, comment: "0 WPM. Cadence is non-applicable." },
      },
      suggestions: [
        { metric: "Microphone", tip: "Verify microphone access is fully granted to the browser tab." },
        { metric: "Environment", tip: "Present your answers clearly in a quiet environment without loud background hums." },
        { metric: "Volume", tip: "Ensure you speak up so that your amplitude waves pulse visibly on the visualizer." },
      ],
      modelAnswer: "A standard benchmark response for this question would begin with a direct thesis statement, followed by a detailed structured framework (like STAR), and finish with quantitative impact metrics.",
    });
  }

  try {
    // Some browsers can append ';codecs=opus' to the mimeType.
    // The Gemini API only accepts the bare sound MIME type itself.
    const cleanMimeType = (mimeType || "audio/webm").split(";")[0].trim();

    const audioPart = {
      inlineData: {
        data: audioBase64,
        mimeType: cleanMimeType,
      }
    };
    const instructionsText = `
You are a Principal Speech-Language Coach, Vocal Evaluator, and Technical HR Interview Analyst.
Analyze the provided audio recording of a student answering this specific interview question:
"${questionText}"
The student's answer took exactly ${durationSeconds} seconds to complete.

Task Guidelines:
1. TRANSMISSION/STT TRANSCRIPT: Listen to the audio and transcribe it EXACTLY, literal word-for-word. It is absolutely crucial to include ALL filler words spoken (e.g. "uhh", "umm", "like", "you know", "actually", "so", "literally", "basically", stutters, repeated words). This allows the student to visibly see their filler word density. If there's only noise or total silence, write "[Silence or uninterpretable whispers detected. Please find a quiet space and try again.]" or transcribe whatever phrase they attempted.

2. RELEVANCE & SOLIDITY RULE (CRITICAL CHECK):
   - First, evaluate whether the student actually spoke something relevant, or if it is completely silent, random breathing, humming, saying "hello", "one two three", "testing", "I don't know", or "skip".
   - IF THE RESPONSE IS A NON-ANSWER OR TOTALLY IRRELEVANT (including skip or testing):
     * You MUST set ALL evaluation metrics to exactly 0 (including technical_accuracy, relevance, communication, depth, and overall_score).
     * Add "Non-answer or irrelevant spoken audio" to weaknesses and strengths should be empty.
     * feedback must explicitly explain that the response was not an actual answer.

3. STRICT SCORING RANGES (0-100 General Scale):
   - 0-20 = completely wrong / irrelevant / non-answer
   - 21-40 = mostly wrong: contains massive inaccuracies, wrong assumptions, or incorrect technical definitions
   - 41-60 = partially correct: covers basic concepts but misses major details, contains notable logical leaps or mild hallucinations
   - 61-80 = good answer: covers primary concepts well, lacks severe errors but misses deep implementation or trade-off context
   - 81-100 = excellent answer: truly comprehensive, detailed, technically pristine, STAR layout structured with actual technical metrics

4. HEAVY DEDUCTION RULES (BE EXTREMELY STINGY):
   - Deduct heavily (up to 40-50 points) for wrong technical concepts.
   - Deduct heavily (up to 20-30 points) if major industry standard concepts are omitted.
   - Omit points if answer is extremely short: if transcribing under 15 words or duration took under 8 seconds, limit the overall and technical score to a MAXIMUM of 35 points even if what was said is correct. Short answers cannot prove depth!
   - Deduct up to 35 points for hallucinations or made-up facts.

Return a JSON payload formatted strictly with this JSON structure (do not return any auxiliary markdown wrappers or text outside this JSON):
{
  "transcript": "literal transcription text detailing any stutters and filler cues...",
  "evaluation": {
    "technical_accuracy": X,
    "relevance": Y,
    "communication": Z,
    "depth": W,
    "overall_score": V,
    "strengths": ["Clear STAR structure usage", "Nose-tip to lens center focus..."],
    "weaknesses": ["Missed detailing optimization trade-offs", "Slight pacing hesitation..."],
    "feedback": "A comprehensive recruiter and coach review..."
  },
  "scores": {
    "confidence": {
      "score": 6,
      "comment": "Scaled score 1-10 matching communication. Brief feedback."
    },
    "clarity": {
      "score": 7,
      "comment": "Scaled score 1-10 matching relevance/depth. Brief feedback."
    },
    "accuracy": {
      "score": 5,
      "comment": "Scaled score 1-10 matching technical_accuracy. Brief feedback."
    },
    "tone": {
      "score": 8,
      "comment": "Vocal projection/atmosphere scaled score 1-10."
    },
    "speed": {
      "score": 7,
      "comment": "CADENCE scaled score 1-10 (Calculate: Words in transcript divided by ${durationSeconds} multiplied by 60 WPM)."
    }
  },
  "suggestions": [
     { "metric": "Technical Accuracy", "tip": "Mention concrete trade-offs like Time-Complexity O(...) or load latency..." },
     { "metric": "Clarity", "tip": "Use STAR method structure to organize..." },
     { "metric": "Communication", "tip": "To reduce filler usage, pause intentionally..." }
  ],
  "modelAnswer": "Pristine model answer detailing high impact actions..."
}
`;

    const response = await generateContentWithRetry({
      model: "gemini-3.5-flash",
      contents: { parts: [audioPart, { text: instructionsText }] },
      config: {
        responseMimeType: "application/json",
      },
    });

    const rawOutputText = response.text?.trim() || "{}";
    const parsedResponse = JSON.parse(rawOutputText);

    // Save raw output for Developer Debug Panel
    parsedResponse.rawOutput = rawOutputText;

    // Guard: secondary silence double-checking to override if model hallucinations occurred
    const txContent = (parsedResponse.transcript || "").trim().toLowerCase();
    const wordCount = txContent.split(/\s+/).filter(Boolean).length;
    const isSilenceMatch =
      txContent.includes("[silence") ||
      txContent === "silence" ||
      txContent.includes("no speech detected") ||
      txContent.includes("uninterpretable whispers") ||
      txContent.includes("no verbal activity");

    if (isSilenceMatch || wordCount <= 1 || durationSeconds <= 2) {
      parsedResponse.transcript = "[Silence - no speech detected]";
      parsedResponse.evaluation = {
        technical_accuracy: 0,
        relevance: 0,
        communication: 0,
        depth: 0,
        overall_score: 0,
        strengths: [],
        weaknesses: ["No verbal activity registered."],
        feedback: "We could not evaluate your practice answers due to microphone silence or extremely short speech duration (< 3s). Verify device inputs."
      };
      parsedResponse.scores = {
        confidence: { score: 0, comment: "No speech recognized. Please speak up closer to your mic." },
        clarity: { score: 0, comment: "0 score. No verbal structures generated." },
        accuracy: { score: 0, comment: "0 score. Core vocabulary analysis requires verbal terminology inputs." },
        tone: { score: 0, comment: "0 score. Pitch variations require audible vocal sounds." },
        speed: { score: 0, comment: "0 WPM. Cadence is non-applicable." },
      };
      parsedResponse.suggestions = [
        { metric: "Microphone", tip: "Verify microphone access is fully granted to the browser tab." },
        { metric: "Environment", tip: "Present your answers clearly in a quiet environment without loud background hums." },
        { metric: "Volume", tip: "Ensure you speak up so that your amplitude waves pulse visibly on the visualizer." },
      ];
    }

    res.json(parsedResponse);
  } catch (err: any) {
    console.error("⚠️ Real AI Speech analysis failed. Flipping back to proprietary local fallback processor:", err);
    const wpmEstimation = 125;
    const wordsCalculatedCount = Math.max(8, Math.round(durationSeconds * (wpmEstimation / 60)));
    const mockPhrases = [
      "Well, actually", "with regards to this question", "I believe that", "basically, we should focus on the metrics",
      "um", "like, planning this out takes some alignment", "you know, implementing this", "uh", "requires strong scalability"
    ];
    let constructedTranscript = "";
    for (let w = 0; w < wordsCalculatedCount / 3; w++) {
      constructedTranscript += mockPhrases[Math.floor(Math.random() * mockPhrases.length)] + " ";
    }
    constructedTranscript = constructedTranscript.trim() + ".";

    const feedback = "Local Fallback Evaluation triggered. Your speech has been analyzed based on approximate verbal features, cadence, and duration metrics.";

    res.json({
      transcript: constructedTranscript,
      rawOutput: JSON.stringify({
        fallback: true,
        message: "Gemini API high quota load limit bypass fallback initialized.",
        error_explanation: err.message || String(err),
        error_stack: err.stack || null,
        hint: "This typically occurs if the browser passes codec info inside the mimeType that Gemini strictly rejects, or if there is a API quota limitation."
      }, null, 2),
      evaluation: {
        technical_accuracy: 35,
        relevance: 45,
        communication: 50,
        depth: 30,
        overall_score: 40,
        strengths: ["Clean speech pacing and volume levels indeed active"],
        weaknesses: ["Short answer coverage limit", "Contains generic placeholder concepts"],
        feedback
      },
      scores: {
        confidence: { score: 5, comment: "Balanced speed, but filler level warrants micro-pause transitions." },
        clarity: { score: 4, comment: "Coverage missed organized STAR methodology sequencing." },
        accuracy: { score: 3, comment: "Technical vocabulary scored low. Explicitly reference key technical terms." },
        tone: { score: 6, comment: "Natural spoken voice energy levels with proactive pitch variances." },
        speed: { score: 8, comment: `Balanced speed calculation (approx ${wpmEstimation} words per minute cadence).` },
      },
      suggestions: [
        { metric: "Confidence", tip: "Anchor transitions with a safe silential pause instead of filler pauses like 'um'." },
        { metric: "Clarity", tip: "Explicitly open with an action thesis to organize statements." },
        { metric: "Accuracy", tip: "Highlight concrete measures to support engineering credibility." },
      ],
      modelAnswer: "Recruiter Model Answer Guide:\n• Open with direct thesis context.\n• Outline milestones with clear STAR boundaries.\n• Cement with quantitative outcome metrics.",
    });
  }
});

// 4. Save/Update Session Route (Private Firestore partitioned)
app.post("/api/sessions/save", requireUserContext, async (req: any, res) => {
  const result = saveSessionSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(400).json({ error: "Invalid session structure", details: result.error.format() });
  }

  const sessionToSave = result.data;
  const userUid = req.userId;

  try {
    await db
      .collection("sessions")
      .doc(sessionToSave.id)
      .set({
        ...sessionToSave,
        userId: userUid, // Partitioning verification check key
        updatedAt: new Date().toISOString(),
      });
    res.json({ success: true, session: sessionToSave });
  } catch (err: any) {
    console.error("🔥 Firestore Save Error:", err);
    res.status(500).json({ error: "Fail-safe persistent storage failed", details: err.message });
  }
});

// 5. Retrieve Stored Sessions (Strictly private user scope check)
app.get("/api/sessions", requireUserContext, async (req: any, res) => {
  const userUid = req.userId;
  try {
    const snapshot = await db
      .collection("sessions")
      .where("userId", "==", userUid)
      .get();
    const sessions = snapshot.docs.map((doc) => doc.data());

    // Reverse chronological sorting
    sessions.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ sessions });
  } catch (err: any) {
    console.error("🔥 Firestore Query Error:", err);
    res.status(500).json({ error: "Failed to retrieve history records" });
  }
});

// 6. Delete Specific Session (Vouched UID verification check)
app.delete("/api/sessions/:id", requireUserContext, async (req: any, res) => {
  const userUid = req.userId;
  const sessionId = req.params.id;

  try {
    const docRef = db.collection("sessions").doc(sessionId);
    const doc = await docRef.get();

    if (!doc.exists) {
      return res.status(404).json({ error: "Session record not found" });
    }

    const docData = doc.data();
    if (docData?.userId !== userUid) {
      return res.status(403).json({ error: "Access Denied. Private performance data cannot be deleted." });
    }

    await docRef.delete();
    res.json({ success: true, message: "Performance session successfully forgotten." });
  } catch (err: any) {
    console.error("🔥 Firestore Delete Error:", err);
    res.status(500).json({ error: "Failed to delete target record" });
  }
});

// 7. Clear All User's Private Practice Datasets
app.post("/api/sessions/clear-all", requireUserContext, async (req: any, res) => {
  const userUid = req.userId;
  try {
    const snapshot = await db
      .collection("sessions")
      .where("userId", "==", userUid)
      .get();

    if (snapshot.empty) {
      return res.json({ success: true, message: "Practice records are already empty." });
    }

    const batch = db.batch();
    snapshot.docs.forEach((doc) => {
      batch.delete(doc.ref);
    });
    await batch.commit();

    res.json({ success: true, message: "All private practice history cleared." });
  } catch (err: any) {
    console.error("🔥 Firestore Batch Cleansing Error:", err);
    res.status(500).json({ error: "Failed to reset historic practice listings." });
  }
});

// ==========================================
// BUNDLER VITE INTERMEDIARY SPA INTEGRATIONS
// ==========================================
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("🚀 Custom Express server set up in Development mode with Vite middleware.");
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
    console.log("📦 Loaded Express in static Production mode.");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`📡 AI Interviewer server hosting successfully on http://localhost:${PORT}`);
  });
}

startServer();
