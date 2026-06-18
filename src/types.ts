/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
export type DomainType = 
  | "software_engineering" 
  | "hr_behavioral" 
  | "product_management" 
  | "finance_business"
  | "pitch_presentation";

export interface ScoreMetric {
  score: number;
  comment: string;
}

export interface MetricScores {
  confidence: ScoreMetric;
  clarity: ScoreMetric;
  accuracy: ScoreMetric;
  tone: ScoreMetric;
  speed: ScoreMetric; // Speed includes calculated words per minute (WPM)
}

export interface Suggestion {
  metric: string;
  tip: string;
}

export interface PostureMetrics {
  motionLevelAvg: number; // Avg movement percentage detected (0 - 100)
  postureScore: number;   // Calculated posture score (0 - 100)
  postureComment: string; // Custom posture/movement feedback
  eyeContactScore?: number; // 0 - 100
  confidenceScore?: number; // 0 - 100
  attentionScore?: number;  // 0 - 100
  lookingAwayDuration?: number;
  faceAbsenceDuration?: number;
  slouchingDuration?: number;
  leaningDuration?: number;
  constantHeadTurning?: boolean;
  excessiveMovement?: boolean;
  neckAngleAvg?: number;
}

export interface DetailedEvaluation {
  technical_accuracy: number; // 0-100
  relevance: number;          // 0-100
  communication: number;      // 0-100
  depth: number;              // 0-100
  overall_score: number;      // 0-100
  strengths: string[];
  weaknesses: string[];
  feedback: string;
}

export interface Question {
  id: string;
  questionText: string;
  modelAnswer?: string;
  userAnswer?: string; // Transcribed text
  scores?: MetricScores;
  evaluation?: DetailedEvaluation;
  rawGeminiOutput?: string;
  suggestions?: Suggestion[];
  durationSeconds?: number;
  wordCount?: number;
  wpm?: number;
  audioBase64?: string; // Optional: client-side playback capability
  completed: boolean;
  posture?: PostureMetrics; // Computer Vision movement feedback
}

export interface Session {
  id: string;
  domain: DomainType;
  createdAt: string;
  questions: Question[];
  completed: boolean;
  overallScores?: {
    confidence: number;
    clarity: number;
    accuracy: number;
    tone: number;
    speed: number;
    wpmAvg: number;
    posture?: number; // Summarized average computer vision posture/gestures score (0 - 100)
    eyeContact?: number; // 0 - 100
    attention?: number;  // 0 - 100
    confidenceScore?: number; // 0 - 100
    finalWeightedScore?: number; // 0 - 100, calculated with the formula
  };
}
