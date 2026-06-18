/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useState, useEffect, useMemo, useRef } from "react";
import { 
  Briefcase, 
  User, 
  Compass, 
  DollarSign, 
  Presentation, 
  ChevronRight, 
  History, 
  BarChart2, 
  Plus, 
  Trash2, 
  VolumeX, 
  Volume2, 
  ArrowRight, 
  Sparkles, 
  AlertCircle, 
  TrendingUp,
  Download,
  Info,
  Loader,
  Activity
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { DomainType, Question, Session, MetricScores, Suggestion } from "./types";
import AudioRecorder from "./components/AudioRecorder";
import RadarChart from "./components/RadarChart";
import { exportSessionToPDF } from "./utils/pdfExport";
import InterviewCamera from "./components/InterviewCamera";
import { auth, googleProvider, signInAnonymously } from "./firebase";
import { onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, User as FirebaseUser } from "firebase/auth";

export default function App() {
  // Authentication states
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // Navigation & Screen controllers
  const [activeTab, setActiveTab] = useState<"practice" | "history" | "overview">("practice");
  const [currentSession, setCurrentSession] = useState<Session | null>(null);
  const [activeQuestionIndex, setActiveQuestionIndex] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isRecordingActive, setIsRecordingActive] = useState(false);
  const [evalSubTab, setEvalSubTab] = useState<"speech" | "screen" | "strict" | "debug">("speech");
  const [reportTab, setReportTab] = useState<"speech" | "screen" | "strict" | "debug">("speech");

  // Computer Vision posture holder
  const lastPostureRef = useRef<any>(null);

  // Custom TTS settings
  const [isMuted, setIsMuted] = useState(false);

  // Setup options
  const [selectedDomain, setSelectedDomain] = useState<DomainType>("software_engineering");
  const [questionCount, setQuestionCount] = useState<number>(3);
  const [customPitchContext, setCustomPitchContext] = useState<string>("");
  const [isInitializingQuestions, setIsInitializingQuestions] = useState(false);

  // Session logs loaded from server
  const [pastSessions, setPastSessions] = useState<Session[]>([]);
  const [systemError, setSystemError] = useState<string | null>(null);

  // Auth observer subscription
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setIsAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Fetch histories when user changes
  useEffect(() => {
    if (user) {
      fetchPastSessions();
    } else {
      setPastSessions([]);
    }
  }, [user]);

  const fetchPastSessions = async () => {
    if (!auth.currentUser) return;
    try {
      const res = await fetch("/api/sessions", {
        headers: {
          "x-user-uid": auth.currentUser.uid,
        },
      });
      if (!res.ok) throw new Error("Could not pull historic practices");
      const data = await res.json();
      setPastSessions(data.sessions || []);
    } catch (err: any) {
      console.warn("Sessions read failure:", err.message);
    }
  };

  // Text-to-speech option
  const speakQuestion = (text: string) => {
    if (isMuted) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      // Select appropriate English speaking voice if available
      const voices = window.speechSynthesis.getVoices();
      const idealRecruiterVoice = voices.find(v => 
        v.lang.startsWith("en") && (v.name.includes("Google") || v.name.includes("Natural") || v.name.includes("Samantha"))
      );
      if (idealRecruiterVoice) {
        utterance.voice = idealRecruiterVoice;
      }
      utterance.rate = 0.95; // professional paced steady speed
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn("Browser Speech Synthesis not initialized", e);
    }
  };

  // Speaks current question text upon view entry
  useEffect(() => {
    if (currentSession && !currentSession.completed) {
      const activeQ = currentSession.questions[activeQuestionIndex];
      if (activeQ && !activeQ.completed) {
        // slight buffer for page transition complete
        const timer = setTimeout(() => {
          speakQuestion(activeQ.questionText);
        }, 700);
        return () => clearTimeout(timer);
      }
    }
  }, [currentSession, activeQuestionIndex]);

  // Handle Question Generation setup
  const handleStartPractice = async () => {
    setIsInitializingQuestions(true);
    setSystemError(null);
    try {
      const response = await fetch("/api/questions/generate", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "x-user-uid": auth.currentUser?.uid || ""
        },
        body: JSON.stringify({
          domain: selectedDomain,
          count: questionCount,
          customPitch: customPitchContext,
        }),
      });

      if (!response.ok) {
        throw new Error(await response.text() || "Failed to establish connections to generator.");
      }

      const data = await response.json();
      if (!data.questions || data.questions.length === 0) {
        throw new Error("No queries generated from Gemini AI.");
      }

      // Initialize session object
      const formattedQuestions: Question[] = data.questions.map((q: any) => ({
        id: q.id || `q_${Math.random().toString(36).substr(2, 9)}`,
        questionText: q.questionText,
        completed: false,
      }));

      const newSession: Session = {
        id: `sess_${Date.now()}`,
        domain: selectedDomain,
        createdAt: new Date().toISOString(),
        questions: formattedQuestions,
        completed: false,
      };

      setCurrentSession(newSession);
      setActiveQuestionIndex(0);
    } catch (err: any) {
      console.error(err);
      setSystemError(err.message || "An unexpected setup error occurred. Please verify your GEMINI_API_KEY is active.");
    } finally {
      setIsInitializingQuestions(false);
    }
  };

  // Receive completed spoken audio package and pipeline to server evaluation
  const handleRecordingComplete = async (
    base64Audio: string, 
    mimeType: string, 
    durationSeconds: number,
    isSilent?: boolean
  ) => {
    if (!currentSession) return;
    setIsProcessing(true);
    setSystemError(null);

    const currentPosture = lastPostureRef.current;
    lastPostureRef.current = null;

    const activeQuestion = currentSession.questions[activeQuestionIndex];
    try {
      const response = await fetch("/api/answers/analyze", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "x-user-uid": auth.currentUser?.uid || ""
        },
        body: JSON.stringify({
          audioBase64: base64Audio,
          mimeType,
          questionText: activeQuestion.questionText,
          durationSeconds,
          isSilent,
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || "AI analysis endpoint returned an error.");
      }

      const evalData = await response.json();

      // Formulate scores block conforming to MetricScores types
      const scores: MetricScores = {
        confidence: {
          score: evalData.scores?.confidence?.score ?? 0,
          comment: evalData.scores?.confidence?.comment ?? "",
        },
        clarity: {
          score: evalData.scores?.clarity?.score ?? 0,
          comment: evalData.scores?.clarity?.comment ?? "",
        },
        accuracy: {
          score: evalData.scores?.accuracy?.score ?? 0,
          comment: evalData.scores?.accuracy?.comment ?? "",
        },
        tone: {
          score: evalData.scores?.tone?.score ?? 0,
          comment: evalData.scores?.tone?.comment ?? "",
        },
        speed: {
          score: evalData.scores?.speed?.score ?? 0,
          comment: evalData.scores?.speed?.comment ?? "",
        },
      };

      // Formulate clean suggestions array
      const suggestions: Suggestion[] = (evalData.suggestions || []).map((s: any) => ({
        metric: s.metric || "Speech",
        tip: s.tip || "Adjust phrasing clarity.",
      }));

      // Calculate approximate metric scores
      const wordCount = evalData.transcript ? evalData.transcript.split(/\s+/).length : 0;

      // Update actual active question in state memory
      const updatedQuestions = currentSession.questions.map((q, idx) => {
        if (idx === activeQuestionIndex) {
          return {
            ...q,
            completed: true,
            userAnswer: evalData.transcript,
            modelAnswer: evalData.modelAnswer,
            scores,
            evaluation: evalData.evaluation,
            rawGeminiOutput: evalData.rawOutput,
            suggestions,
            durationSeconds,
            wordCount,
            posture: currentPosture || undefined,
          };
        }
        return q;
      });

      const updatedSession = {
        ...currentSession,
        questions: updatedQuestions,
      };

      setCurrentSession(updatedSession);
      // Async-persist to local database automatically
      await saveSessionToServer(updatedSession);
    } catch (err: any) {
      console.error(err);
      setSystemError(err.message || "Failed to analyze your verbal response. Please retry.");
    } finally {
      setIsProcessing(false);
    }
  };

  // Helper saving session package to server store
  const saveSessionToServer = async (session: Session) => {
    try {
      const response = await fetch("/api/sessions/save", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "x-user-uid": auth.currentUser?.uid || ""
        },
        body: JSON.stringify(session),
      });
      if (response.ok) {
        fetchPastSessions(); // update local history tracker state
      }
    } catch (e) {
      console.error("Autosave backing up failed locally:", e);
    }
  };

  // Advance to next generated interview prompt or trigger checkout layout
  const handleNextStep = async () => {
    if (!currentSession) return;
    if (activeQuestionIndex < currentSession.questions.length - 1) {
      setActiveQuestionIndex(prev => prev + 1);
      setEvalSubTab("speech"); // Reset to Speech sub-tab for the next question
    } else {
      // Calculate overall session average metrics across answered questions
      const answered = currentSession.questions.filter(q => q.completed);
      const totalCount = answered.length || 1;
      let sumConfidence = 0;
      let sumClarity = 0;
      let sumAccuracy = 0;
      let sumTone = 0;
      let sumSpeed = 0;
      let sumWordCount = 0;
      let sumDuration = 0;
      let sumPostureRaw = 0;
      let postureCount = 0;

      let totalTech = 0;
      let totalComm = 0;
      let totalPosture = 0;
      let totalEye = 0;
      let totalConf = 0;

      answered.forEach(q => {
        if (q.scores) {
          sumConfidence += q.scores.confidence.score;
          sumClarity += q.scores.clarity.score;
          sumAccuracy += q.scores.accuracy.score;
          sumTone += q.scores.tone.score;
          sumSpeed += q.scores.speed.score;
        }
        if (q.posture?.postureScore !== undefined) {
          sumPostureRaw += q.posture.postureScore;
          postureCount++;
        }
        sumWordCount += q.wordCount || 0;
        sumDuration += q.durationSeconds || 1;

        // Cumulative aggregates scaled to 0-100 for the final formula
        totalTech += q.evaluation?.technical_accuracy ?? (q.scores ? q.scores.accuracy.score * 10 : 0);
        totalComm += q.evaluation?.communication ?? (q.scores ? q.scores.clarity.score * 10 : 0);
        totalPosture += q.posture?.postureScore ?? 80;
        totalEye += q.posture?.eyeContactScore ?? 80;
        totalConf += q.posture?.confidenceScore ?? (q.scores ? q.scores.confidence.score * 10 : 80);
      });

      const avgTech = Math.round(totalTech / totalCount);
      const avgComm = Math.round(totalComm / totalCount);
      const avgPostureScore = Math.round(totalPosture / totalCount);
      const avgEyeContact = Math.round(totalEye / totalCount);
      const avgConfidenceScore = Math.round(totalConf / totalCount);

      // Formulas computation
      const finalWeightedScore = Math.round(
        (avgTech * 0.60) +
        (avgComm * 0.15) +
        (avgPostureScore * 0.10) +
        (avgEyeContact * 0.10) +
        (avgConfidenceScore * 0.05)
      );

      const overallScores = {
        confidence: Math.round((sumConfidence / totalCount) * 10) / 10,
        clarity: Math.round((sumClarity / totalCount) * 10) / 10,
        accuracy: Math.round((sumAccuracy / totalCount) * 10) / 10,
        tone: Math.round((sumTone / totalCount) * 10) / 10,
        speed: Math.round((sumSpeed / totalCount) * 10) / 10,
        wpmAvg: Math.round((sumWordCount / (sumDuration || 1)) * 60),
        posture: postureCount > 0 ? Math.round((sumPostureRaw / postureCount) * 10) / 10 : undefined,
        eyeContact: avgEyeContact,
        attention: avgComm,
        confidenceScore: avgConfidenceScore,
        finalWeightedScore,
      };

      const finalizedSession: Session = {
        ...currentSession,
        completed: true,
        overallScores,
      };

      setCurrentSession(finalizedSession);
      await saveSessionToServer(finalizedSession);
    }
  };

  // Skip current question
  const handleSkipQuestion = () => {
    if (!currentSession) return;
    const updatedQuestions = currentSession.questions.map((q, idx) => {
      if (idx === activeQuestionIndex) {
        return {
          ...q,
          completed: false, // will signify skipped in reports
        };
      }
      return q;
    });

    const updatedSession = {
      ...currentSession,
      questions: updatedQuestions,
    };

    setCurrentSession(updatedSession);
    handleNextStep();
  };

  // Trigger local session reset
  const handleResetPractice = () => {
    if (window.confirm("Are you sure you want to end this practice session? Your progress so far is auto-saved in your history dashboard.")) {
      setCurrentSession(null);
      setActiveQuestionIndex(0);
      setSystemError(null);
    }
  };

  // Delete historic session records
  const handleDeleteSession = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm("Delete this evaluation report permanently?")) return;
    try {
      const res = await fetch(`/api/sessions/${id}`, { 
        method: "DELETE",
        headers: {
          "x-user-uid": auth.currentUser?.uid || ""
        }
      });
      if (res.ok) {
        setPastSessions(prev => prev.filter(s => s.id !== id));
        if (currentSession?.id === id) {
          setCurrentSession(null);
        }
      }
    } catch (err) {
      console.warn("Delete failure", err);
    }
  };

  // Reload history item into panel view
  const handleLoadSession = (session: Session) => {
    setCurrentSession(session);
    setActiveTab("practice");
  };

  // Highlights stutters & vocal filler habits cleanly in the UI for the student
  const renderHighlightedTranscript = (text: string) => {
    if (!text) return <span className="text-neutral-400 italic">No text transcript captured from recording.</span>;
    // Standard stutters and heavy conversational fillers
    const fillerWords = [
      "um", "uh", "umm", "uhh", "like", "you know", "actually", "so",
      "literally", "basically", "aaaa", "stuttering", "err", "eh"
    ];

    const words = text.split(/(\s+)/); // Capture splitting spaces as individual blocks to preserve shape
    return words.map((chunk, idx) => {
      const cleanWord = chunk.toLowerCase().trim().replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, "");
      if (fillerWords.includes(cleanWord)) {
        return (
          <span 
            key={`filler-${idx}`} 
            className="px-1.5 py-0.5 mx-0.5 rounded bg-red-100 text-red-700 font-mono text-xs font-semibold border border-red-200 cursor-help inline-block line-clamp-1 hover:bg-red-200"
            title="Slowing pacing or introducing silent pauses stops vocal fillers."
          >
            {chunk}
          </span>
        );
      }
      return <span key={`w-${idx}`} className="text-neutral-800">{chunk}</span>;
    });
  };

  // Compute stats across history records
  const statistics = useMemo(() => {
    const fullyCompleted = pastSessions.filter(s => s.completed && s.overallScores);
    if (fullyCompleted.length === 0) return null;

    let totalSessions = fullyCompleted.length;
    let avgConfidence = 0;
    let avgClarity = 0;
    let avgAccuracy = 0;
    let avgTone = 0;
    let avgSpeed = 0;
    let avgPosture = 0;
    let postureSessionsCount = 0;

    fullyCompleted.forEach(s => {
      if (s.overallScores) {
        avgConfidence += s.overallScores.confidence;
        avgClarity += s.overallScores.clarity;
        avgAccuracy += s.overallScores.accuracy;
        avgTone += s.overallScores.tone;
        avgSpeed += s.overallScores.speed;
        if (s.overallScores.posture !== undefined) {
          avgPosture += s.overallScores.posture;
          postureSessionsCount++;
        }
      }
    });

    return {
      count: totalSessions,
      confidence: Math.round((avgConfidence / totalSessions) * 10) / 10,
      clarity: Math.round((avgClarity / totalSessions) * 10) / 10,
      accuracy: Math.round((avgAccuracy / totalSessions) * 10) / 10,
      tone: Math.round((avgTone / totalSessions) * 10) / 10,
      speed: Math.round((avgSpeed / totalSessions) * 10) / 10,
      posture: postureSessionsCount > 0 ? Math.round((avgPosture / postureSessionsCount) * 10) / 10 : undefined,
    };
  }, [pastSessions]);

  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-neutral-50 flex flex-col items-center justify-center p-6 text-center font-sans" id="auth-loading-screen">
        <div className="flex flex-col items-center gap-3">
          <Loader size={40} className="animate-spin text-cyan-500" />
          <p className="text-xs text-neutral-500 font-semibold font-display tracking-wide animate-pulse">
            Establishing practice security credentials...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-neutral-50 flex flex-col items-center justify-center p-4 sm:p-6 text-center font-sans" id="login-container">
        {/* Subtle decorator lights */}
        <div className="absolute top-0 right-0 w-80 h-80 bg-cyan-100/10 rounded-full blur-3xl -z-10"></div>
        <div className="absolute bottom-0 left-0 w-60 h-60 bg-indigo-100/10 rounded-full blur-2xl -z-10"></div>

        <div className="bg-white border border-neutral-100 rounded-[32px] p-8 max-w-sm w-full shadow-xl relative">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-cyan-500 to-indigo-600 flex items-center justify-center text-white shadow-md mx-auto mb-5">
            <Sparkles size={22} className="animate-pulse" />
          </div>
          <h2 className="font-display font-black text-xl text-neutral-800 tracking-tight leading-tight">
            AI Interview Labs
          </h2>
          <p className="text-[9px] text-neutral-400 font-display font-medium mt-1 tracking-widest uppercase">
            Delivery & Speech Analytics Sandbox
          </p>
          <p className="text-xs text-neutral-500 font-display mt-4 mb-6 leading-relaxed px-2">
            Securely evaluate verbal pacing, professional posture, and dynamic vocal accuracies. Log in to synchronize your evaluations.
          </p>

          {systemError && (
            <div className="mb-4 bg-red-50 border border-red-100 rounded-xl p-3 text-left flex gap-1.5 text-red-700 text-[10px]">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span className="whitespace-pre-line leading-relaxed">{systemError}</span>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <button
              onClick={async () => {
                try {
                  setSystemError(null);
                  await signInWithPopup(auth, googleProvider);
                } catch (e: any) {
                  console.error("Popup block or login error:", e);
                  if (e.code === "auth/unauthorized-domain" || (e.message && e.message.includes("unauthorized-domain"))) {
                    setSystemError(
                      "🔒 Firebase Auth Domain Whitelisting Required:\n\n" +
                      "This Cloud Run preview domain is not whitelisted in your Firebase Console.\n\n" +
                      "To resolve this:\n" +
                      "1. Open your Firebase Console -> Authentication -> Settings -> Authorized Domains.\n" +
                      "2. Add these two domains:\n" +
                      "   • ais-dev-aoihyyeq7uq5chh5emzfhe-620300964410.asia-southeast1.run.app\n" +
                      "   • ais-pre-aoihyyeq7uq5chh5emzfhe-620300964410.asia-southeast1.run.app\n\n" +
                      "💡 Alternatively: Click 'Practice Anonymously' below! It runs instantly with full database persistence linked to your local safe session."
                    );
                  } else if (e.code === "auth/popup-closed-by-user" || e.code === "auth/popup-blocked") {
                    // Fallback to redirect if popup is blocked
                    await signInWithRedirect(auth, googleProvider);
                  } else {
                    setSystemError("Google sign-in popup was truncated or blocked by browser settings: " + (e.message || e));
                  }
                }
              }}
              className="flex items-center justify-center gap-2.5 w-full bg-neutral-900 hover:bg-neutral-800 text-white font-display text-xs font-bold py-3.5 px-5 rounded-2xl shadow-sm transition active:translate-y-0.5 cursor-pointer"
              id="google-login-btn"
            >
              <svg className="w-4 h-4 text-white shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12.24 10.285V13.4h6.887c-.275 1.56-1.556 4.58-6.887 4.58-4.606 0-8.36-3.81-8.36-8.5s3.754-8.5 8.36-8.5c2.62 0 4.385 1.09 5.39 2.05l2.45-2.355C18.35 1.015 15.54 0 12.24 0 5.58 0 0 5.37 0 12s5.58 12 12.24 12c6.96 0 11.57-4.8 11.57-11.5 0-.785-.085-1.385-.19-1.785H12.24z" />
              </svg>
              <span>Continue with Google</span>
            </button>

            <div className="flex items-center my-1.5">
              <div className="flex-1 h-px bg-neutral-100"></div>
              <span className="text-[9px] font-mono font-bold text-neutral-400 uppercase px-2.5">or</span>
              <div className="flex-1 h-px bg-neutral-100"></div>
            </div>

            <button
              onClick={async () => {
                try {
                  setSystemError(null);
                  await signInAnonymously();
                } catch (e: any) {
                  setSystemError("Sandbox login failed. Verification services offline.");
                }
              }}
              className="flex items-center justify-center gap-2 w-full bg-cyan-50 hover:bg-cyan-100 text-cyan-800 font-display text-xs font-bold py-3.5 px-5 rounded-2xl border border-cyan-100/50 transition active:translate-y-0.5 cursor-pointer"
              id="anonymous-login-btn"
            >
              <User size={13} className="text-cyan-600" />
              <span>Practice Anonymously</span>
            </button>
          </div>

          <div className="h-px bg-neutral-100 my-5"></div>
          <div className="text-[9px] text-neutral-400 font-display flex items-start gap-1 justify-center leading-relaxed">
            <span>🛡️</span>
            <span>Assessments are private and mapped safely inside your personalized sandbox.</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col antialiased selection:bg-cyan-200" id="main-app">
      {/* Pristine Minimalist Top Bar Design */}
      <header className="bg-white border-b border-neutral-100 sticky top-0 z-40" id="header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Logo Brand Title */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-500 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-cyan-500/10">
              <Sparkles size={18} className="animate-pulse" />
            </div>
            <div>
              <h1 className="font-display font-extrabold text-base text-neutral-800 tracking-tight leading-none flex items-center gap-2">
                AI Interviewer <span className="bg-cyan-100 text-cyan-800 text-[10px] font-bold px-1.5 py-0.5 rounded-md">PROTOLAB</span>
              </h1>
              <p className="text-[10px] text-neutral-400 font-display mt-0.5">Evaluate Spoken Delivery & Confidence Cadences</p>
            </div>
          </div>

          {/* Navigation Controls */}
          <nav className="flex items-center gap-1 sm:gap-2">
            <button 
              onClick={() => { setActiveTab("practice"); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold font-display transition-all ${
                activeTab === "practice" 
                  ? "bg-cyan-500 text-white shadow-sm shadow-cyan-400/20" 
                  : "text-neutral-500 hover:bg-neutral-100"
              }`}
            >
              <Briefcase size={14} />
              <span>Practice Area</span>
            </button>
            <button 
              onClick={() => { setActiveTab("history"); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold font-display transition-all ${
                activeTab === "history" 
                  ? "bg-cyan-500 text-white shadow-sm shadow-cyan-400/20" 
                  : "text-neutral-500 hover:bg-neutral-100"
              }`}
            >
              <History size={14} />
              <span>Diagnostic Logs ({pastSessions.length})</span>
            </button>
            <button 
              onClick={() => { setActiveTab("overview"); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold font-display transition-all ${
                activeTab === "overview" 
                  ? "bg-cyan-500 text-white shadow-sm shadow-cyan-400/20" 
                  : "text-neutral-500 hover:bg-neutral-100"
              }`}
            >
              <BarChart2 size={14} />
              <span>Growth Analytics</span>
            </button>
          </nav>

          {/* Recruiter synthetic voice controls */}
          <div className="hidden md:flex items-center gap-1 bg-neutral-100 p-1 rounded-lg">
            <button 
              onClick={() => setIsMuted(!isMuted)} 
              className={`p-1.5 rounded ${isMuted ? "bg-neutral-200 text-neutral-400" : "bg-white text-neutral-700 shadow-sm"}`}
              title={isMuted ? "Acoustic TTS read-back muted" : "Recruiter Voice active"}
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <span className="text-[9px] font-mono font-bold uppercase text-neutral-500 px-1.5">Recruiter Voice</span>
          </div>

          {/* User Account Session Controls */}
          <div className="flex items-center gap-2 border-l border-neutral-100 pl-4 ml-1">
            {user.isAnonymous ? (
              <div className="flex items-center gap-1.5" id="profile-block">
                <div className="w-7 h-7 rounded-lg bg-neutral-100 flex items-center justify-center text-neutral-500 border border-neutral-200" title="Anonymous Practice Guest">
                  <User size={13} />
                </div>
                <div className="hidden md:flex flex-col text-left">
                  <span className="text-[9px] font-bold text-neutral-700 leading-none">Sandbox Guest</span>
                  <button
                    onClick={async () => {
                      try {
                        await signInWithPopup(auth, googleProvider);
                      } catch (e) {
                        console.warn("Credential grouping error:", e);
                      }
                    }}
                    className="text-[7.5px] font-bold text-cyan-600 hover:text-cyan-800 underline mt-0.5 tracking-wider uppercase text-left"
                  >
                    Link Google
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-1.5" id="profile-block">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt="User"
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-lg border border-neutral-200 object-cover"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-lg bg-cyan-100 flex items-center justify-center text-cyan-700 font-bold text-[10px] uppercase">
                    {(user.displayName || user.email || "U").charAt(0)}
                  </div>
                )}
                <div className="hidden md:flex flex-col text-left">
                  <span className="text-[9px] font-bold text-neutral-700 leading-none max-w-[85px] truncate" title={user.displayName || user.email || ""}>
                    {user.displayName || "Google Speaker"}
                  </span>
                  <span className="text-[7px] font-mono text-neutral-400 mt-0.5">Verified Labs</span>
                </div>
              </div>
            )}
            <button
              onClick={() => {
                if (window.confirm("Are you sure you want to log out of your practice session?")) {
                  signOut(auth);
                  setCurrentSession(null);
                }
              }}
              className="text-[9.5px] font-bold text-neutral-400 hover:text-red-500 px-2 py-1.5 hover:bg-neutral-50 rounded-lg transition"
              id="header-signout-btn"
              title="Sign Out"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* Main Container Stage */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Core system-wide error displays */}
        {systemError && (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4 flex gap-3 text-red-800 font-display text-sm animate-shake shadow-xs">
            <AlertCircle className="shrink-0 text-red-500" size={18} />
            <div>
              <h5 className="font-bold">System API Pipeline Interrupt</h5>
              <p className="text-xs text-red-700 mt-0.5">{systemError}</p>
            </div>
            <button 
              onClick={() => setSystemError(null)} 
              className="text-xs font-bold text-red-600 underline hover:text-red-800 ml-auto focus:outline-none"
            >
              Acknowledge
            </button>
          </div>
        )}

        {/* ==================================================== */}
        {/* TAB 1: PRACTICE WORKSPACE AREA */}
        {/* ==================================================== */}
        {activeTab === "practice" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" id="practice-workspace">
            {/* INITIAL MODE: Session Settings configuration */}
            {!currentSession && (
              <div className="col-span-12 max-w-3xl mx-auto w-full animate-fade-in" id="setup-panel">
                <div className="bg-white border border-neutral-100 rounded-3xl p-6 sm:p-10 shadow-sm relative overflow-hidden">
                  {/* Subtle decorative background lights */}
                  <div className="absolute top-0 right-0 w-80 h-80 bg-cyan-200/10 rounded-full blur-3xl -z-10"></div>
                  <div className="absolute bottom-0 left-0 w-60 h-60 bg-indigo-200/5 rounded-full blur-2xl -z-10"></div>

                  <div className="flex items-center gap-2 text-cyan-600 font-semibold font-display text-xs uppercase tracking-wider mb-2">
                    <Sparkles size={14} />
                    <span>LOW-PRESSURE TRAINING INTERVIEWS</span>
                  </div>
                  <h2 className="font-display font-extrabold text-2xl sm:text-3xl text-neutral-800 tracking-tight leading-tight">
                    Practice your speech flow and evaluation curves in real-time
                  </h2>
                  <p className="text-neutral-500 text-xs sm:text-sm font-display mt-2 max-w-xl leading-relaxed">
                    Build professional executive presence. Choose your tech role domain block, state an optional background context, and speak directly into the browser.
                  </p>

                  <div className="h-px bg-neutral-100 my-6"></div>

                  {/* Form fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mb-6">
                    {/* Domain role selector button cards */}
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold font-display uppercase tracking-wider text-neutral-500 mb-2">
                        1. Select Practice Domain
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                        {[
                          { key: "software_engineering", label: "Tech / Coding", icon: Briefcase, color: "border-sky-200 text-sky-700 bg-sky-50" },
                          { key: "hr_behavioral", label: "HR Fit", icon: User, color: "border-teal-200 text-teal-700 bg-teal-50" },
                          { key: "product_management", label: "Product Strategy", icon: Compass, color: "border-indigo-200 text-indigo-700 bg-indigo-50" },
                          { key: "finance_business", label: "Finance / Business", icon: DollarSign, color: "border-purple-200 text-purple-700 bg-purple-50" },
                          { key: "pitch_presentation", label: "Startup Pitch", icon: Presentation, color: "border-amber-200 text-amber-700 bg-amber-50" },
                        ].map((dom) => {
                          const IconComp = dom.icon;
                          const isSel = selectedDomain === dom.key;
                          return (
                            <button
                              key={dom.key}
                              onClick={() => setSelectedDomain(dom.key as DomainType)}
                              className={`flex flex-col items-center justify-center p-3 text-center border rounded-2xl transition-all focus:outline-none ${
                                isSel 
                                  ? `${dom.color} border-slate-400 ring-2 ring-slate-400/25` 
                                  : "border-neutral-200 bg-white hover:bg-neutral-50 hover:border-neutral-300 text-neutral-600"
                              }`}
                            >
                              <IconComp size={20} className="mb-1.5 shrink-0" />
                              <span className="font-display font-bold text-[11px] leading-tight mt-1">{dom.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Choose counts */}
                    <div>
                      <label className="block text-xs font-bold font-display uppercase tracking-wider text-neutral-500 mb-2">
                        2. Number of Questions
                      </label>
                      <select 
                        value={questionCount}
                        onChange={(e) => setQuestionCount(Number(e.target.value))}
                        className="w-full bg-white border border-neutral-200 text-neutral-700 text-xs rounded-xl p-3 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                      >
                        <option value={1}>1 Question (Quick Check)</option>
                        <option value={3}>3 Questions (Recommended)</option>
                        <option value={5}>5 Questions (Deep Drill)</option>
                      </select>
                    </div>

                    {/* Customizable option parameter */}
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold font-display uppercase tracking-wider text-neutral-500 mb-2 flex items-center justify-between">
                        <span>3. Customize your interview (Optional)</span>
                        <span className="text-[10px] text-neutral-400 normal-case font-normal">Adapts questions around custom projects</span>
                      </label>
                      <textarea
                        value={customPitchContext}
                        onChange={(e) => setCustomPitchContext(e.target.value)}
                        placeholder="E.g., 'A decentralized web application built with Drizzle ORM and Postgres' or 'Preparing for a campus pitch on food recycling solutions'..."
                        className="w-full bg-white border border-neutral-200 text-neutral-700 text-xs rounded-xl p-3 h-16 resize-none focus:outline-none focus:ring-2 focus:ring-cyan-500"
                        maxLength={250}
                      />
                    </div>
                  </div>

                  {/* Submission dispatch action */}
                  <div className="flex items-center justify-end">
                    <button
                      onClick={handleStartPractice}
                      disabled={isInitializingQuestions}
                      className="w-full sm:w-auto font-display font-semibold text-xs bg-neutral-900 border border-neutral-900 hover:bg-neutral-800 rounded-xl text-white px-8 py-3 flex items-center gap-2 justify-center shadow-md cursor-pointer transition active:translate-y-0.5"
                      id="launch-interview-btn"
                    >
                      {isInitializingQuestions ? (
                        <>
                          <Loader size={15} className="animate-spin" />
                          <span>Preparing custom questions...</span>
                        </>
                      ) : (
                        <>
                          <span>Establish Lab Interview</span>
                          <ArrowRight size={15} />
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* INTERACTIVE WORKING MODE: Dynamic questionnaire interface */}
            {currentSession && !currentSession.completed && (
              <>
                {/* Left side column: Progress indicators */}
                <div className="col-span-12 lg:col-span-4 flex flex-col gap-4 animate-fade-in" id="left-column">
                  <div className="bg-white border border-neutral-100 p-4 rounded-2xl shadow-sm">
                    <div className="flex items-center justify-between mb-3 border-b border-neutral-100 pb-2">
                      <div>
                        <span className="text-[10px] uppercase font-bold tracking-wider text-neutral-400 font-display">Active Lab</span>
                        <h4 className="font-display font-bold text-xs text-neutral-700">Interview Timeline</h4>
                      </div>
                      <button 
                        onClick={handleResetPractice}
                        className="flex items-center gap-1 text-[10px] text-red-500 font-semibold uppercase hover:underline"
                      >
                        <Trash2 size={11} /> Reset
                      </button>
                    </div>

                    {/* Vertical checklist progression tracks */}
                    <div className="flex flex-col gap-2">
                      {currentSession.questions.map((q, qIdx) => {
                        const isActive = qIdx === activeQuestionIndex;
                        const isDone = q.completed;
                        return (
                          <div 
                            key={q.id}
                            className={`flex items-start gap-2.5 p-2 rounded-xl transition-all ${
                              isActive 
                                ? "bg-cyan-50/50 border border-cyan-200/60" 
                                : "border border-transparent"
                            }`}
                          >
                            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold font-mono transition ${
                              isDone
                                ? "bg-emerald-500 text-white"
                                : isActive 
                                  ? "bg-cyan-500 text-white"
                                  : "bg-neutral-100 text-neutral-500"
                            }`}>{qIdx + 1}</span>
                            <div className="flex-1 min-w-0">
                              <p className={`text-[10px] font-display font-semibold transition ${isActive ? "text-neutral-800" : "text-neutral-400"}`}>
                                Question {qIdx + 1}
                              </p>
                              <p className={`text-[9px] font-sans truncate ${isActive ? "text-neutral-600" : "text-neutral-400"}`}>
                                {q.questionText}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Camera self-practice mirror feed element */}
                  <InterviewCamera 
                    isRecording={isRecordingActive} 
                    onMovementComplete={(posture) => {
                      lastPostureRef.current = posture;
                    }}
                  />
                </div>

                {/* Right side column: Active question and recorder pane */}
                <div className="col-span-12 lg:col-span-8 flex flex-col gap-5 animate-fade-in" id="right-column">
                  {/* Primary Question panel */}
                  <div className="bg-white border border-neutral-100 rounded-3xl p-5 sm:p-7 shadow-sm">
                    <div className="flex items-center justify-between mb-4">
                      <span className="bg-neutral-100 text-neutral-600 font-mono text-[10px] font-bold px-2 py-0.5 rounded-md">
                        Prompt {activeQuestionIndex + 1} of {currentSession.questions.length}
                      </span>
                      <button
                        onClick={() => speakQuestion(currentSession.questions[activeQuestionIndex].questionText)}
                        className="flex items-center gap-1.5 text-[10px] font-display font-bold text-cyan-600 hover:text-cyan-700 bg-cyan-50 hover:bg-cyan-100/80 px-2.5 py-1 rounded-md transition"
                        title="Speech output review"
                      >
                        <Volume2 size={13} /> Play Recruiter Sound
                      </button>
                    </div>

                    <h3 className="font-display font-extrabold text-lg sm:text-xl text-neutral-800 leading-snug tracking-tight mb-2">
                       {currentSession.questions[activeQuestionIndex].questionText}
                    </h3>
                    <p className="text-xs text-neutral-400 font-display italic mb-6">
                      Recruiter is listening. Speak clearly, organize utilizing corporate structures, and avoid humming while articulating trade-offs.
                    </p>

                    <div className="h-px bg-neutral-100 my-4"></div>

                    {/* Conditional render: active answer or already processed result page */}
                    {!currentSession.questions[activeQuestionIndex].completed ? (
                      <AudioRecorder 
                        questionText={currentSession.questions[activeQuestionIndex].questionText}
                        isProcessing={isProcessing}
                        onRecordingComplete={handleRecordingComplete}
                        onRecordingStateChange={setIsRecordingActive}
                      />
                    ) : (
                      // Display Question feedback panel before moving on
                      <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100 animate-fade-in mt-4">
                        {/* Tab selector for Speech vs Screen vs Strict vs Debug */}
                        <div className="grid grid-cols-2 md:grid-cols-4 border-b border-slate-200 mb-4 bg-white p-1 rounded-xl gap-2 shadow-xs" id="question-eval-tabs-group">
                          <button
                            onClick={() => setEvalSubTab("speech")}
                            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold font-display transition cursor-pointer ${
                              evalSubTab === "speech"
                                ? "bg-cyan-500 text-white shadow-xs"
                                : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800"
                            }`}
                            id="q-speech-tab-btn"
                          >
                            🗣️ Speech
                          </button>
                          <button
                            onClick={() => setEvalSubTab("screen")}
                            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold font-display transition cursor-pointer ${
                              evalSubTab === "screen"
                                ? "bg-pink-500 text-white shadow-xs"
                                : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800"
                            }`}
                            id="q-screen-tab-btn"
                          >
                            👁️ Biomechanics
                          </button>
                          <button
                            onClick={() => setEvalSubTab("strict")}
                            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold font-display transition cursor-pointer ${
                              evalSubTab === "strict"
                                ? "bg-indigo-600 text-white shadow-xs"
                                : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800"
                            }`}
                            id="q-strict-tab-btn"
                          >
                            📈 Strict Assessment
                          </button>
                          <button
                            onClick={() => setEvalSubTab("debug")}
                            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold font-display transition cursor-pointer ${
                              evalSubTab === "debug"
                                ? "bg-slate-800 text-white shadow-xs"
                                : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800"
                            }`}
                            id="q-debug-tab-btn"
                          >
                            🛠️ Dev Debug
                          </button>
                        </div>

                        {evalSubTab === "speech" && (
                          <div className="animate-fade-in flex flex-col gap-3">
                            <div className="flex items-center gap-1.5 text-cyan-600 font-bold font-display text-[10px]">
                              <svg className="w-3.5 h-3.5 text-cyan-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z" />
                              </svg>
                              <span className="uppercase tracking-wider">SPEECH TRANSCRIPT & COMMUNICATION SIGNATURE</span>
                            </div>

                            {/* Interactive highlights visual block */}
                            <div className="bg-white border border-neutral-100 rounded-xl p-3 text-xs leading-relaxed max-h-40 overflow-y-auto">
                              <div className="border-b border-slate-100 pb-1.5 mb-1.5 text-[9px] font-bold text-neutral-400 uppercase tracking-wider font-display">
                                Visual filler highlights:
                              </div>
                              {renderHighlightedTranscript(currentSession.questions[activeQuestionIndex].userAnswer || "")}
                            </div>

                            {/* Standard metric bars breakdown */}
                            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 my-1">
                              {[
                                { label: "Confidence", scores: currentSession.questions[activeQuestionIndex].scores?.confidence, color: "bg-sky-500" },
                                { label: "Clarity", scores: currentSession.questions[activeQuestionIndex].scores?.clarity, color: "bg-teal-500" },
                                { label: "Accuracy", scores: currentSession.questions[activeQuestionIndex].scores?.accuracy, color: "bg-indigo-500" },
                                { label: "Tone", scores: currentSession.questions[activeQuestionIndex].scores?.tone, color: "bg-purple-500" },
                                { label: "Pacing (Speed)", scores: currentSession.questions[activeQuestionIndex].scores?.speed, color: "bg-amber-500" },
                              ].map((item) => (
                                <div key={item.label} className="bg-white p-2.5 border border-neutral-100 rounded-lg text-center shadow-xs">
                                  <span className="text-[9px] font-bold text-neutral-500 font-display block mb-1">{item.label}</span>
                                  <div className="flex items-center justify-center gap-1">
                                    <span className="font-mono font-bold text-xs text-neutral-800">{item.scores?.score ?? 0}</span>
                                    <span className="text-[10px] text-neutral-400">/10</span>
                                  </div>
                                  <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
                                    <div className={`h-full ${item.color}`} style={{ width: `${(item.scores?.score ?? 0) * 10}%` }}></div>
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Ideal benchmarking */}
                            {currentSession.questions[activeQuestionIndex].modelAnswer && (
                              <div className="bg-cyan-50/40 border border-cyan-100 rounded-xl p-3 text-xs text-neutral-700">
                                <span className="font-bold text-cyan-800 font-display text-[10px] block mb-1 uppercase tracking-wider flex items-center gap-1">
                                  <Info size={12} /> Model Answer reference comparison
                                </span>
                                <p className="leading-relaxed whitespace-pre-line text-neutral-600">{currentSession.questions[activeQuestionIndex].modelAnswer}</p>
                              </div>
                            )}
                          </div>
                        )}

                        {evalSubTab === "screen" && (
                          <div className="animate-fade-in flex flex-col gap-3">
                            <div className="flex items-center gap-1.5 text-pink-700 font-bold font-display text-[10px]">
                              <svg className="w-3.5 h-3.5 text-pink-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                              </svg>
                              <span className="uppercase tracking-wider">KINETIC POSTURE & GESTURE AUDIT (COMPUTER VISION)</span>
                            </div>

                            {currentSession.questions[activeQuestionIndex].posture ? (
                              <div className="bg-white border border-pink-100/70 rounded-xl p-4 flex flex-col gap-3 shadow-xs">
                                <div className="flex flex-wrap items-center gap-4">
                                  <div className="bg-pink-50/60 border border-pink-100 px-3 py-2 rounded-lg text-center shrink-0 min-w-[95px]">
                                    <span className="text-[8px] font-bold text-pink-500 font-display block uppercase leading-none mb-1">Posture Score</span>
                                    <span className="font-mono font-extrabold text-pink-600 text-base leading-none">
                                      {currentSession.questions[activeQuestionIndex].posture?.postureScore}
                                    </span>
                                    <span className="text-[9px] text-pink-400">/100</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-100 px-3 py-2 rounded-lg text-center shrink-0 min-w-[95px]">
                                    <span className="text-[8px] font-bold text-neutral-400 font-display block uppercase leading-none mb-1">Avg Motion</span>
                                    <span className="font-mono font-extrabold text-neutral-700 text-base leading-none">
                                      {currentSession.questions[activeQuestionIndex].posture?.motionLevelAvg}%
                                    </span>
                                  </div>
                                  <div className="flex-1 text-neutral-700 text-xs italic font-display leading-relaxed border-l-2 border-pink-200 pl-3">
                                    "{currentSession.questions[activeQuestionIndex].posture?.postureComment}"
                                  </div>
                                </div>
                                <div className="mt-1 bg-pink-50/30 rounded-lg p-2.5 border border-pink-100/40 text-[10px] text-pink-800 leading-normal">
                                  <span className="font-bold block uppercase tracking-wide text-[8px] text-pink-700 mb-1">PRO-POSTURE TIP FOR BUSINESS PRESENTATIONS:</span>
                                    Maintain steady alignment within the focus guides, speak with deliberate upper arm stillness, and use hand movements only to emphasize major qualitative trade-offs.
                                </div>
                              </div>
                            ) : (
                              <div className="bg-white border border-dashed border-neutral-200 rounded-xl p-6 text-center text-neutral-400 flex flex-col items-center justify-center gap-2">
                                <svg className="w-8 h-8 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                </svg>
                                <span className="text-xs font-bold font-display text-neutral-500">No telemetry was captured</span>
                                <p className="text-[10px] leading-snug max-w-xs text-neutral-400">
                                  Enable camera options in the previous step and stay seated in head-frame alignment to automatically compute presentation postures.
                                </p>
                              </div>
                            )}
                          </div>
                        )}

                        {evalSubTab === "strict" && (
                          <div className="animate-fade-in flex flex-col gap-3">
                            <div className="flex items-center gap-1.5 text-indigo-700 font-bold font-display text-[10px]">
                              <Sparkles size={12} className="text-indigo-600 shrink-0" />
                              <span className="uppercase tracking-wider">RECRUITER AUDIT: STINGY RATING PIPELINE</span>
                            </div>

                            {currentSession.questions[activeQuestionIndex].evaluation ? (
                              <div className="bg-white border border-indigo-100 rounded-xl p-4 flex flex-col gap-3 shadow-xs">
                                {/* Score grids */}
                                <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                                  {[
                                    { label: "Tech Accuracy", score: currentSession.questions[activeQuestionIndex].evaluation?.technical_accuracy, color: "bg-indigo-600" },
                                    { label: "Topic Relevance", score: currentSession.questions[activeQuestionIndex].evaluation?.relevance, color: "bg-emerald-600" },
                                    { label: "Communication", score: currentSession.questions[activeQuestionIndex].evaluation?.communication, color: "bg-cyan-600" },
                                    { label: "Expert Depth", score: currentSession.questions[activeQuestionIndex].evaluation?.depth, color: "bg-amber-600" },
                                    { label: "Overall Score", score: currentSession.questions[activeQuestionIndex].evaluation?.overall_score, color: "bg-indigo-700 font-bold" },
                                  ].map((it) => (
                                    <div key={it.label} className="bg-slate-50/50 p-2.5 border border-slate-100 rounded-lg text-center">
                                      <span className="text-[8px] font-bold text-neutral-500 uppercase tracking-wide block mb-1">{it.label}</span>
                                      <div className="flex items-center justify-center gap-0.5">
                                        <span className="font-mono font-black text-sm text-neutral-800">{it.score ?? 0}</span>
                                        <span className="text-[9px] text-neutral-400">/100</span>
                                      </div>
                                      <div className="w-full bg-neutral-100 h-1 rounded-full mt-1.5 overflow-hidden">
                                        <div className={`h-full ${it.color}`} style={{ width: `${it.score ?? 0}%` }}></div>
                                      </div>
                                      <span className="text-[7px] text-neutral-400 mt-1 block">
                                        {(it.score ?? 0) <= 20 ? "Wrong" : (it.score ?? 0) <= 40 ? "Mostly Wrong" : (it.score ?? 0) <= 60 ? "Partial" : (it.score ?? 0) <= 80 ? "Good" : "Excellent"}
                                      </span>
                                    </div>
                                  ))}
                                </div>

                                <div className="border-t border-slate-100 pt-3 flex flex-col gap-2">
                                  <div className="text-xs text-neutral-700 leading-relaxed font-display">
                                    <strong className="text-indigo-900 block text-[9px] uppercase tracking-wide mb-1">Recruiter Panel Feedback Statement:</strong>
                                    "{currentSession.questions[activeQuestionIndex].evaluation?.feedback}"
                                  </div>

                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1 text-[11px]">
                                    <div className="bg-emerald-50/40 border border-emerald-100 rounded-lg p-2.5">
                                      <span className="font-bold text-emerald-800 block text-[8px] uppercase tracking-wider mb-1">✅ Core Auditory Strengths</span>
                                      <ul className="list-disc pl-3 text-neutral-600 space-y-1">
                                        {currentSession.questions[activeQuestionIndex].evaluation?.strengths?.map((s, idx) => (
                                          <li key={idx}>{s}</li>
                                        )) || <li>None noted.</li>}
                                      </ul>
                                    </div>

                                    <div className="bg-rose-50/40 border border-rose-100 rounded-lg p-2.5">
                                      <span className="font-bold text-rose-800 block text-[8px] uppercase tracking-wider mb-1">❌ Technical & Pacing Deficits</span>
                                      <ul className="list-disc pl-3 text-neutral-600 space-y-1">
                                        {currentSession.questions[activeQuestionIndex].evaluation?.weaknesses?.map((w, idx) => (
                                          <li key={idx}>{w}</li>
                                        )) || <li>None noted.</li>}
                                      </ul>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="bg-white border border-dashed border-neutral-200 rounded-xl p-6 text-center text-neutral-400">
                                No strict recruiter assessments available. Complete an answer to audit.
                              </div>
                            )}
                          </div>
                        )}

                        {evalSubTab === "debug" && (
                          <div className="animate-fade-in flex flex-col gap-3 font-mono text-xs">
                            <div className="flex items-center gap-1.5 text-slate-700 font-bold font-display text-[10px]">
                              <Activity size={12} className="text-slate-600 shrink-0" />
                              <span className="uppercase tracking-wider">SANDBOX DEVELOPER TRACE PANEL</span>
                            </div>

                            <div className="bg-slate-900 text-slate-200 rounded-xl p-4 overflow-x-auto flex flex-col gap-2 shadow-inner border border-slate-800">
                              <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-1.5 text-[8px] text-slate-400">
                                <span>ENVIRONMENT TRACE DISCOVERY</span>
                                <span className="text-emerald-400">STATUS: VERIFIED</span>
                              </div>

                              <div className="grid grid-cols-2 gap-x-4 gap-y-1 pb-2 border-b border-slate-800 text-[10px]">
                                <div><span className="text-slate-400">AI Model Used:</span> gemini-3.5-flash</div>
                                <div><span className="text-slate-400">Speech Duration:</span> {currentSession.questions[activeQuestionIndex].durationSeconds || 0}s</div>
                                <div><span className="text-slate-400">Live Posture:</span> {currentSession.questions[activeQuestionIndex].posture?.postureScore || 0}/100</div>
                                <div><span className="text-slate-400">Eye Contact:</span> {currentSession.questions[activeQuestionIndex].posture?.eyeContactScore || 0}/100</div>
                                <div><span className="text-slate-450">Attention Score:</span> {currentSession.questions[activeQuestionIndex].posture?.attentionScore || 0}/100</div>
                                <div><span className="text-slate-450">Posture Confidence:</span> {currentSession.questions[activeQuestionIndex].posture?.confidenceScore || 0}/100</div>
                                <div><span className="text-slate-450">Kinetic Jitter level:</span> {currentSession.questions[activeQuestionIndex].posture?.motionLevelAvg || 0}%</div>
                                <div><span className="text-slate-450">Neck Angle average:</span> {currentSession.questions[activeQuestionIndex].posture?.neckAngleAvg || 0}°</div>
                              </div>

                              <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-1">Raw AI Speech Response JSON:</div>
                              <pre className="text-[9px] text-emerald-400 leading-normal max-h-48 overflow-y-auto whitespace-pre-wrap font-mono p-2 bg-slate-950 rounded border border-slate-800">
                                {currentSession.questions[activeQuestionIndex].rawGeminiOutput || "No AI JSON output saved inside active session question. Complete recording first."}
                              </pre>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 mt-4 pt-2 border-t border-slate-200">
                          <button
                            onClick={handleNextStep}
                            className="bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg px-4 py-2 text-xs font-semibold font-display shadow flex items-center gap-1 tracking-tight"
                          >
                            <span>
                              {activeQuestionIndex < currentSession.questions.length - 1 
                                ? "Proceed to Next Question" 
                                : "Finish Practice & Compute Score"
                              }
                            </span>
                            <ArrowRight size={13} />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Skips controls */}
                    {!currentSession.questions[activeQuestionIndex].completed && (
                      <div className="flex justify-end gap-2 mt-4">
                        <button
                          onClick={handleSkipQuestion}
                          className="text-xs text-neutral-400 font-semibold hover:text-neutral-600 py-2 px-3 font-display transition shrink-0"
                        >
                          Skip / Auto-Proceed
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* PRACTICE SESSION COMPLETED: Full scorecard report state */}
            {currentSession && currentSession.completed && (
              <div className="col-span-12 max-w-5xl mx-auto w-full animate-fade-in" id="report-dashboard">
                <div className="bg-white border border-neutral-100 rounded-3xl p-6 sm:p-8 shadow-sm">
                  {/* Scoreboard header */}
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-neutral-100 pb-5 mb-6">
                    <div>
                      <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full font-display">
                        Lab Session completed — Verified
                      </span>
                      <h2 className="font-display font-extrabold text-2xl text-neutral-800 tracking-tight mt-1">
                        {reportTab === "speech" ? "Speech Evaluation Statement" : "Executive On-Screen Posture Audit"}
                      </h2>
                      <p className="text-[10px] text-neutral-400 font-display mt-0.5 uppercase tracking-wide">
                        Practiced domain: <span className="font-semibold text-neutral-600">{selectedDomain.replace("_", " ")}</span>
                      </p>
                    </div>
                    <div className="flex gap-2 w-full sm:w-auto">
                      <button
                        onClick={() => exportSessionToPDF(currentSession)}
                        className="flex-1 sm:flex-none font-display font-bold text-xs bg-cyan-500 hover:bg-cyan-600 border border-cyan-500 hover:border-cyan-600 text-white rounded-lg p-2.5 flex items-center gap-1.5 justify-center shadow focus:outline-none transition active:translate-y-0.5 cursor-pointer"
                        id="pdf-download-btn"
                        title="Download practice statement"
                      >
                        <Download size={14} /> Export Report Card PDF
                      </button>
                      <button
                        onClick={() => {
                          setCurrentSession(null);
                          setActiveQuestionIndex(0);
                        }}
                        className="flex-1 sm:flex-none font-display font-bold text-xs border border-neutral-200 hover:bg-neutral-50 rounded-lg p-2.5 text-neutral-600 flex items-center gap-1.5 justify-center transition active:translate-y-0.5"
                      >
                        <Plus size={14} /> New Practice session
                      </button>
                    </div>
                  </div>

                  {/* STINGY RECRUITER GRAND BANNER & THE WEIGHTED SCORE DISCLOSURE */}
                  <div className="bg-indigo-950 text-indigo-100 rounded-2xl p-5 border border-indigo-900 mb-6 shadow-md relative overflow-hidden">
                    {/* Abstract background graphics with CSS classes */}
                    <div className="absolute right-0 top-0 w-32 h-32 bg-indigo-900/40 rounded-full blur-2xl pointer-events-none" />
                    
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 relative z-10">
                      <div>
                        <div className="flex items-center gap-1.5 text-indigo-300 font-bold font-display text-[10px] uppercase tracking-wider mb-1">
                          <Sparkles size={12} className="text-indigo-400" />
                          STINGY RECRUITER ASSESSMENT WEIGHTED COMPUTATION
                        </div>
                        <h3 className="font-display font-black text-xl text-white tracking-tight mb-1">
                          Overall Recruiter Grade
                        </h3>
                        <p className="text-[11px] text-indigo-200 hover:text-white max-w-xl leading-relaxed">
                          Grade is heavily penalized by posture shifts, brief eye contact drops, technical inaccuracies, or shallow answers under our strict grading criteria.
                        </p>
                        
                        {/* Formula visual breakdown legend */}
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-indigo-300 font-mono mt-3 uppercase border-t border-indigo-900/60 pt-2.5">
                          <span>Tech Accuracy (60%)</span>
                          <span>•</span>
                          <span>Communication (15%)</span>
                          <span>•</span>
                          <span>Posture (10%)</span>
                          <span>•</span>
                          <span>Eye Contact (10%)</span>
                          <span>•</span>
                          <span>Confidence (5%)</span>
                        </div>
                      </div>

                      <div className="bg-indigo-900/60 border border-indigo-800 px-5 py-4 rounded-xl text-center shrink-0 min-w-[130px] flex flex-col justify-center items-center shadow-inner">
                        <span className="text-[9px] font-black tracking-widest text-indigo-300 uppercase block mb-1">Weighted score</span>
                        <div className="text-4xl font-mono font-black text-white leading-none">
                          {currentSession.overallScores?.finalWeightedScore ?? 0}
                        </div>
                        <span className="text-[10px] text-indigo-300 mt-1.5 font-bold">
                          {(currentSession.overallScores?.finalWeightedScore ?? 0) >= 81 ? "🥇 Excellent Grade" : (currentSession.overallScores?.finalWeightedScore ?? 0) >= 61 ? "🥈 Good Rating" : (currentSession.overallScores?.finalWeightedScore ?? 0) >= 41 ? "🥉 Needs Work" : "⚠️ Poor / Failed"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Selector for Overall Report Type: Speech vs Screen */}
                  <div className="flex border-b border-neutral-200 mb-6 bg-neutral-50 p-1 rounded-xl max-w-md mx-auto gap-2" id="overall-tabs-switch">
                    <button
                      onClick={() => setReportTab("speech")}
                      className={`flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-lg text-xs font-bold font-display transition cursor-pointer ${
                        reportTab === "speech"
                          ? "bg-cyan-500 text-white shadow-md transform scale-[1.01]"
                          : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
                      }`}
                      id="report-tab-speech"
                    >
                      🗣️ Speech & Voice Evaluation
                    </button>
                    <button
                      onClick={() => setReportTab("screen")}
                      className={`flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-lg text-xs font-bold font-display transition cursor-pointer ${
                        reportTab === "screen"
                          ? "bg-pink-500 text-white shadow-md transform scale-[1.01]"
                          : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
                      }`}
                      id="report-tab-screen"
                    >
                      👁️ On-Screen & Posture Audit
                    </button>
                  </div>

                  {reportTab === "speech" ? (
                    /* SPEECH EVALUATION REPORT VIEW */
                    <div className="animate-fade-in">
                      {/* Summary visual grids */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 my-6">
                        {/* Radar plot representation block */}
                        <div className="flex flex-col items-center justify-center bg-slate-50/50 rounded-2xl border border-neutral-100 p-4">
                          <h4 className="font-display font-bold text-xs text-neutral-600 mb-4 uppercase tracking-wider">
                             Auditory Communication Profile
                          </h4>
                          <RadarChart 
                            scores={{
                              confidence: currentSession.overallScores?.confidence || 0,
                              clarity: currentSession.overallScores?.clarity || 0,
                              accuracy: currentSession.overallScores?.accuracy || 0,
                              tone: currentSession.overallScores?.tone || 0,
                              speed: currentSession.overallScores?.speed || 0,
                            }}
                            size={280}
                          />
                        </div>

                        {/* Numeric breakdown report details list */}
                        <div className="flex flex-col gap-3 justify-center">
                          <h5 className="font-display font-bold text-xs text-neutral-400 uppercase tracking-wider mb-1">
                            Average Speech Metric Scores
                          </h5>
                          {[
                            { key: "confidence", name: "Executive Confidence", score: currentSession.overallScores?.confidence, comment: "Pacing cadence & vocal firmness output indicators.", progress: "bg-sky-500" },
                            { key: "clarity", name: "Logical Clarity", score: currentSession.overallScores?.clarity, comment: "STAR framing logic alignment & clarity score.", progress: "bg-teal-500" },
                            { key: "accuracy", name: "Technical Accuracy", score: currentSession.overallScores?.accuracy, comment: "Depth of knowledge, correctness, accuracy definitions.", progress: "bg-indigo-500" },
                            { key: "tone", name: "Auditory Tone", score: currentSession.overallScores?.tone, comment: "Inspirational quality, friendliness, vocal drive signature.", progress: "bg-purple-500" },
                            { key: "speed", name: "Enunciation Speed", score: currentSession.overallScores?.speed, comment: `Speech pacing rate (Avg WPM: ${currentSession.overallScores?.wpmAvg ?? 130} WPM).`, progress: "bg-amber-500" },
                          ].map((mtr) => (
                            <div key={mtr.key} className="bg-white border border-neutral-100 p-3 rounded-xl shadow-xs">
                              <div className="flex items-center justify-between mb-1.5">
                                <div>
                                  <span className="font-display font-semibold text-xs text-neutral-800">{mtr.name}</span>
                                  <span className="text-[10px] text-neutral-400 block leading-tight">{mtr.comment}</span>
                                </div>
                                <div className="flex items-baseline gap-0.5">
                                  <span className="font-mono font-extrabold text-sm text-neutral-800">{mtr.score ?? 0}</span>
                                  <span className="text-[10px] text-neutral-400 font-mono">/10</span>
                                </div>
                              </div>
                              {/* Mini Progress bars */}
                              <div className="w-full bg-neutral-100 h-2 rounded-full overflow-hidden">
                                <div className={`h-full ${mtr.progress}`} style={{ width: `${(mtr.score ?? 0) * 10}%` }}></div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Detailed Questionnaire list for Speech */}
                      <div className="mt-8">
                        <h3 className="font-display font-extrabold text-sm text-neutral-700 uppercase tracking-wider mb-4 border-b border-neutral-100 pb-2 flex items-center gap-1.5">
                           🗣️ Spoken Transcript & Recovery Feedback
                        </h3>
                        <div className="flex flex-col gap-4">
                          {currentSession.questions.map((q, idx) => (
                            <div key={q.id} className="border border-neutral-100 rounded-2xl p-4 bg-slate-50/40">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-bold text-cyan-700 font-display">Question {idx + 1}</span>
                                <span className="text-[10px] font-mono text-neutral-400 text-right">{q.durationSeconds || 0} seconds recording</span>
                              </div>
                              <h5 className="font-display font-bold text-xs text-neutral-800 mb-2">
                                {q.questionText}
                              </h5>
                              {!q.completed ? (
                                <p className="text-xs text-neutral-400 italic">User skipped this question during current practice session.</p>
                              ) : (
                                <>
                                  <div className="bg-white rounded-xl border border-neutral-100/50 p-3 text-xs leading-relaxed mb-3">
                                    <span className="text-[9px] font-bold text-neutral-400 uppercase font-display block mb-1">Highlighted spoken answer</span>
                                    {renderHighlightedTranscript(q.userAnswer || "")}
                                  </div>
                                  {q.suggestions && q.suggestions.length > 0 && (
                                    <div className="mt-3 bg-cyan-950 text-cyan-100/95 border border-cyan-800/40 rounded-xl p-3 text-xs">
                                      <span className="font-bold text-cyan-400 text-[10px] font-display uppercase tracking-wider block mb-1">
                                        Actionable Speech Recovery Tips
                                      </span>
                                      <ul className="space-y-1 font-display">
                                        {q.suggestions.map((s, sIdx) => (
                                          <li key={sIdx} className="leading-snug list-disc pl-1 ml-3">
                                            <span className="font-bold text-cyan-300">{s.metric}:</span> {s.tip}
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* SCREEN & POSTURE REPORT VIEW */
                    <div className="animate-fade-in">
                      {/* Summary visual grids */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 my-6">
                        {/* Beautiful speedometer-style Postural gauge card */}
                        <div className="flex flex-col items-center justify-center bg-pink-50/20 rounded-2xl border border-pink-100 p-6 w-full text-center">
                          <h4 className="font-display font-bold text-xs text-pink-700 mb-6 uppercase tracking-wider flex items-center gap-1.5 justify-center">
                            <svg className="w-4 h-4 text-pink-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                            On-Screen Postural Stature
                          </h4>

                          {/* Speedometer circle gauge */}
                          <div className="relative w-44 h-44 flex items-center justify-center rounded-full border-4 border-dashed border-pink-200 bg-white shadow-inner">
                            <div className="flex flex-col items-center">
                              <span className="text-4xl font-extrabold font-mono text-pink-600 leading-none">
                                {currentSession.overallScores?.posture !== undefined 
                                  ? (currentSession.overallScores.posture > 10 ? currentSession.overallScores.posture : Math.round(currentSession.overallScores.posture * 10)) 
                                  : "0"
                                }
                              </span>
                              <span className="text-[10px] font-bold text-neutral-400 font-display uppercase tracking-wide mt-1.5">
                                Overall Presence
                              </span>
                            </div>
                            {currentSession.overallScores?.posture !== undefined && (
                              <div 
                                className="absolute w-4 h-4 bg-pink-500 rounded-full border border-white shadow-md transition-all duration-1000"
                                style={{
                                  transform: `rotate(${((currentSession.overallScores.posture > 10 ? currentSession.overallScores.posture / 100 : currentSession.overallScores.posture / 10)) * 360 - 90}deg) translate(22px) rotate(-${((currentSession.overallScores.posture > 10 ? currentSession.overallScores.posture / 100 : currentSession.overallScores.posture / 10)) * 360 - 90}deg)`
                                }}
                              />
                            )}
                          </div>

                          <div className="mt-5 max-w-xs mx-auto">
                            <span className="text-xs font-semibold text-neutral-800 font-display block mb-1">
                              {currentSession.overallScores?.posture !== undefined && (currentSession.overallScores.posture > 10 ? currentSession.overallScores.posture >= 85 : currentSession.overallScores.posture >= 8.5)
                                ? "Outstanding Presenter Presence!"
                                : currentSession.overallScores?.posture !== undefined && (currentSession.overallScores.posture > 10 ? currentSession.overallScores.posture >= 65 : currentSession.overallScores.posture >= 6.5)
                                ? "Excellent Centering & Steady Posture"
                                : "Substantial camera movement or rigid alignment"
                              }
                            </span>
                            <p className="text-[10px] text-neutral-400 leading-normal">
                              Evaluated based on camera centering alignment, natural upper posture, and physical stability ratios.
                            </p>
                          </div>
                        </div>

                        {/* Kinetic & Postural scores details */}
                        <div className="flex flex-col gap-3 justify-center">
                          <h5 className="font-display font-bold text-xs text-neutral-400 uppercase tracking-wider mb-1">
                            Average Kinetic Metrics
                          </h5>
                          <div className="bg-white border border-neutral-100 p-4 rounded-2xl shadow-xs">
                            <div className="flex items-center justify-between mb-2">
                              <div>
                                <span className="font-display font-bold text-xs text-neutral-800">Kinetic & Gesture Score</span>
                                <span className="text-[10px] text-neutral-400 block leading-tight mt-0.5">Average score across computer vision evaluated practice trials.</span>
                              </div>
                              <span className="font-mono font-extrabold text-sm text-pink-600">
                                {currentSession.overallScores?.posture !== undefined && currentSession.overallScores.posture > 10 
                                  ? `${currentSession.overallScores.posture}/100` 
                                  : `${currentSession.overallScores?.posture || 0}/10`
                                }
                              </span>
                            </div>
                            <div className="w-full bg-neutral-100 h-2 rounded-full overflow-hidden mb-2">
                              <div className="h-full bg-pink-500" style={{ width: `${currentSession.overallScores?.posture !== undefined && currentSession.overallScores.posture > 10 ? currentSession.overallScores.posture : (currentSession.overallScores?.posture || 0) * 10}%` }}></div>
                            </div>
                          </div>

                          <div className="bg-white border border-neutral-100 p-4 rounded-2xl shadow-xs">
                            <h6 className="font-display font-bold text-xs text-neutral-800 mb-1">Presentation Posture Guidelines</h6>
                            <ul className="text-[10px] text-neutral-500 space-y-1 pl-4 list-disc font-display">
                              <li>Stay centered within the oval focus crosshairs of your camera.</li>
                              <li>Avoid fast fidgeting, rapid head shakes, or repetitive torso swaying.</li>
                              <li>Use comfortable, moderate hand gestures near chest height to convey extra passion.</li>
                              <li>Keep your computer monitor raised level with your eyes to project natural authority.</li>
                            </ul>
                          </div>
                        </div>
                      </div>

                      {/* Detailed Questionnaire list for Posture */}
                      <div className="mt-8">
                        <h3 className="font-display font-extrabold text-sm text-pink-700 uppercase tracking-wider mb-4 border-b border-pink-100 pb-2 flex items-center gap-1.5">
                           👁️ Detailed On-Screen Posture & Gesture Audit Log
                        </h3>
                        <div className="flex flex-col gap-4 animate-fade-in">
                          {currentSession.questions.map((q, idx) => (
                            <div key={q.id} className="border border-neutral-100 rounded-2xl p-4 bg-slate-50/40">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-bold text-pink-700 font-display">Question {idx + 1}</span>
                                <span className="text-[10px] font-mono text-neutral-400 text-right">{q.durationSeconds || 0} seconds recording</span>
                              </div>
                              <h5 className="font-display font-bold text-xs text-neutral-800 mb-2">
                                {q.questionText}
                              </h5>
                              {!q.completed ? (
                                <p className="text-xs text-neutral-400 italic">User skipped this question during current practice session.</p>
                              ) : q.posture ? (
                                <div className="bg-white rounded-xl border border-pink-100/70 p-3.5 text-xs shadow-xs">
                                  <div className="flex flex-wrap items-center gap-4">
                                    <div className="bg-pink-50/80 rounded px-2.5 py-1 text-center min-w-[70px]">
                                      <div className="text-[8px] font-bold text-pink-600 uppercase">Score</div>
                                      <div className="font-mono font-extrabold text-sm text-pink-600">{q.posture.postureScore}/10</div>
                                    </div>
                                    <div className="bg-slate-50 rounded px-2.5 py-1 text-center min-w-[70px]">
                                      <div className="text-[8px] font-bold text-neutral-400 uppercase">Avg Motion</div>
                                      <div className="font-mono font-semibold text-sm text-neutral-700">{q.posture.motionLevelAvg}%</div>
                                    </div>
                                    <div className="flex-[1] text-neutral-700 font-display italic text-xs leading-relaxed border-l-2 border-pink-100 pl-3">
                                      "{q.posture.postureComment}"
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <p className="text-xs text-neutral-400 italic">No camera/movement metrics were recorded for this question.</p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* PRACTICE SESSION COMPLETED: Full scorecard report state */}
            {currentSession && currentSession.completed && (
              <div className="col-span-12 max-w-5xl mx-auto w-full animate-fade-in" id="report-dashboard">
                {/* Visual statistics overview elements */}
              </div>
            )}
          </div>
        )}

        {/* ==================================================== */}
        {/* TAB 2: DIAGNOSTIC LOGS / HISTORIES */}
        {/* ==================================================== */}
        {activeTab === "history" && (
          <div className="max-w-4xl mx-auto w-full animate-fade-in" id="history-area">
            <div className="bg-white border border-neutral-100 rounded-3xl p-6 shadow-sm">
              <div className="flex items-center justify-between border-b border-neutral-100 pb-4 mb-5">
                <div>
                  <h3 className="font-display font-extrabold text-lg text-neutral-800">Your practice scorecard list</h3>
                  <p className="text-xs text-neutral-400 font-display">Reload or delete prior executive presentations evaluates.</p>
                </div>
                {pastSessions.length > 0 && (
                  <button
                    onClick={async () => {
                      if(window.confirm("Are you sure you want to completely erase your practice history?")) {
                        await fetch("/api/sessions/clear-all", { 
                          method: "POST",
                          headers: {
                            "x-user-uid": auth.currentUser?.uid || ""
                          }
                        });
                        setPastSessions([]);
                      }
                    }}
                    className="text-xs font-bold text-red-500 hover:text-red-700 bg-red-50 px-3 py-1.5 rounded-lg transition"
                  >
                    Clear All History
                  </button>
                )}
              </div>

              {pastSessions.length === 0 ? (
                <div className="text-center py-12 flex flex-col items-center justify-center gap-3">
                  <div className="w-12 h-12 bg-neutral-100 rounded-full flex items-center justify-center text-neutral-400">
                    <History size={24} />
                  </div>
                  <div>
                    <h5 className="font-display font-bold text-sm text-neutral-700">Audit logs empty</h5>
                    <p className="text-xs text-neutral-400 font-display mt-0.5">Complete at least one multi-question interview session to plot trends.</p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {pastSessions.map((sess) => {
                    const dateFormatted = new Date(sess.createdAt).toLocaleDateString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit"
                    });
                    const answered = sess.questions.filter(q => q.completed).length;
                    return (
                      <div
                        key={sess.id}
                        onClick={() => handleLoadSession(sess)}
                        className="border border-neutral-100 hover:border-cyan-200 hover:bg-slate-50/50 p-4 rounded-xl cursor-pointer transition flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-display font-bold text-xs text-neutral-800 capitalize">
                              {sess.domain.replace("_", " ")}
                            </span>
                            <span className="text-[10px] text-neutral-400 font-mono">
                              • {dateFormatted}
                            </span>
                          </div>
                          <p className="text-[10px] text-neutral-400 mt-0.5 font-display flex items-center gap-1">
                            <span>{answered} of {sess.questions.length} answered successfully.</span>
                            {sess.completed && sess.overallScores && (
                              <span className="text-emerald-600 font-semibold">
                                (Average Speech: {
                                  Math.round(((
                                    sess.overallScores.confidence +
                                    sess.overallScores.clarity +
                                    sess.overallScores.accuracy +
                                    sess.overallScores.tone +
                                    sess.overallScores.speed
                                  ) / 5) * 10) / 10
                                }/10
                                {sess.overallScores.posture !== undefined && ` • Screen Presence: ${sess.overallScores.posture}/10`}
                                )
                              </span>
                            )}
                          </p>
                        </div>
                        {/* Control buttons */}
                        <div className="flex items-center gap-2 self-stretch sm:self-auto justify-end">
                          {sess.completed && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                exportSessionToPDF(sess);
                              }}
                              className="text-neutral-500 hover:text-cyan-600 p-1.5 hover:bg-cyan-50 rounded transition"
                              title="Download report card"
                            >
                              <Download size={14} />
                            </button>
                          )}
                          <button
                            onClick={(e) => handleDeleteSession(sess.id, e)}
                            className="text-neutral-400 hover:text-red-500 p-1.5 hover:bg-red-50 rounded transition"
                            title="Delete record card"
                          >
                            <Trash2 size={14} />
                          </button>
                          <ChevronRight size={16} className="text-neutral-300 hidden sm:block" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================================================== */}
        {/* TAB 3: ANALYTICS OVERVIEW AND GROWTH */}
        {/* ==================================================== */}
        {activeTab === "overview" && (
          <div className="max-w-4xl mx-auto w-full animate-fade-in" id="analytics-area">
            <div className="bg-white border border-neutral-100 rounded-3xl p-6 shadow-sm">
              <div className="border-b border-neutral-100 pb-4 mb-5">
                <h3 className="font-display font-extrabold text-lg text-neutral-800">Communications Trajectory Dashboard</h3>
                <p className="text-xs text-neutral-400 font-display">Assess structural communication metric growth across practicing occurrences.</p>
              </div>

              {!statistics ? (
                <div className="text-center py-12 flex flex-col items-center justify-center gap-3">
                  <div className="w-12 h-12 bg-neutral-100 rounded-full flex items-center justify-center text-neutral-400">
                    <TrendingUp size={24} />
                  </div>
                  <div>
                    <h5 className="font-display font-bold text-sm text-neutral-700">Audit logs empty</h5>
                    <p className="text-xs text-neutral-400 font-display mt-0.5">Complete at least one multi-question interview session to plot trends.</p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-6">
                  {/* Visual stat grid blocks */}
                  <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
                    {[
                      { label: "Confidence", avg: statistics.confidence, color: "text-sky-500" },
                      { label: "Logical Clarity", avg: statistics.clarity, color: "text-teal-500" },
                      { label: "Technical Accuracy", avg: statistics.accuracy, color: "text-indigo-500" },
                      { label: "Auditory Tone", avg: statistics.tone, color: "text-purple-500" },
                      { label: "Cadence Speed", avg: statistics.speed, color: "text-amber-500" },
                      ...(statistics.posture !== undefined ? [{ label: "On-Screen Presence", avg: statistics.posture, color: "text-pink-500" }] : []),
                    ].map((stat) => (
                      <div key={stat.label} className="bg-slate-50/50 border border-neutral-100 p-4 rounded-xl text-center">
                        <span className="text-[10px] text-neutral-400 font-bold uppercase tracking-wider font-display block mb-1">{stat.label}</span>
                        <div className="flex items-baseline justify-center gap-0.5">
                          <span className={`text-2xl font-extrabold font-mono ${stat.color}`}>{stat.avg}</span>
                          <span className="text-[10px] text-neutral-400">/10</span>
                        </div>
                        <span className="text-[9px] text-neutral-400 font-display block mt-1">Practice Average</span>
                      </div>
                    ))}
                  </div>

                  {/* Growth suggestions text container */}
                  <div className="bg-cyan-50 border border-cyan-100 rounded-2xl p-5 text-xs text-cyan-800">
                    <h4 className="font-display font-bold text-xs text-cyan-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                      <Sparkles size={14} className="text-cyan-600 animate-pulse" />
                      <span>Executive Speech Coach Diagnosis</span>
                    </h4>
                    <p className="leading-relaxed text-neutral-700">
                      Based on your {statistics.count} practice iterations, your strongest suit lies in <span className="font-bold text-cyan-900">Technical Accuracy</span>. 
                      However, visual analytics indicate regular vocal filler stutters average around <span className="font-bold text-cyan-900">Logical Clarity ({statistics.clarity}/10)</span>.
                    </p>
                    <div className="mt-3 space-y-2">
                      <div className="flex gap-2">
                        <span className="w-5 h-5 rounded-full bg-cyan-200 flex items-center justify-center text-[10px] text-cyan-950 font-bold shrink-0 mt-0.5">1</span>
                        <p className="text-neutral-600 leading-snug">
                          <span className="font-bold text-cyan-950">Intentionally pause for keyframes:</span> When migrating ideas, formulate silence inside your verbal tracks. A half-second pause is perceived as professional pacing, whereas humming "ummm" shows phrasing anxiety.
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <span className="w-5 h-5 rounded-full bg-cyan-200 flex items-center justify-center text-[10px] text-cyan-950 font-bold shrink-0 mt-0.5">2</span>
                        <p className="text-neutral-600 leading-snug">
                          <span className="font-bold text-cyan-950">Employ structural framework anchors:</span> For behavioral fit sessions, explicitly label your progress: "Firstly, the context... secondly, my actions... thirdly, our metric result outcome."
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Decorative footer */}
      <footer className="bg-white border-t border-neutral-100 py-6 mt-12 text-center" id="footer-branding">
        <span className="text-[10px] font-mono text-neutral-400">
          POWERED BY GEMINI 3.5 FLASH • STANDARD WEB AUDIO MEDIARECORDER CAPTURES • PORT 3000 MIDDLEWARE BINDINGS
        </span>
      </footer>
    </div>
  );
}
