/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useState, useEffect, useRef } from "react";
import { Mic, Square, Loader, AlertCircle, Volume2 } from "lucide-react";

interface AudioRecorderProps {
  onRecordingComplete: (base64Audio: string, mimeType: string, durationSeconds: number, isSilent?: boolean) => void;
  isProcessing: boolean;
  questionText: string;
  onRecordingStateChange?: (isRecording: boolean) => void;
}

export default function AudioRecorder({ 
  onRecordingComplete, 
  isProcessing, 
  questionText,
  onRecordingStateChange 
}: AudioRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // References for Media capture
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const startTimeRef = useRef<number>(0);
  const maxSoundLevelRef = useRef<number>(0);

  // References for visual waveform rendering
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  // Reset timer and state when question changes
  useEffect(() => {
    stopVisualizer();
    setIsRecording(false);
    onRecordingStateChange?.(false);
    setDuration(0);
    setError(null);
    audioChunksRef.current = [];
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      stopVisualizer();
    };
  }, [questionText]);

  // Visualizer loop for drawing a gorgeous glowing wave matching vocal amplitude
  const startVisualizer = (stream: MediaStream) => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      const audioContext = new AudioCtx();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;

      const source = audioContext.createMediaStreamSource(stream);
      source.connect(analyser);

      audioContextRef.current = audioContext;
      analyserRef.current = analyser;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const draw = () => {
        if (!isRecording && !analyserRef.current) return;
        animationFrameRef.current = requestAnimationFrame(draw);

        analyser.getByteFrequencyData(dataArray);

        // Track the maximum audio amplitude (volume) detected so far
        let frameMax = 0;
        for (let i = 0; i < bufferLength; i++) {
          if (dataArray[i] > frameMax) {
            frameMax = dataArray[i];
          }
        }
        if (frameMax > maxSoundLevelRef.current) {
          maxSoundLevelRef.current = frameMax;
        }

        // Clear canvas
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Draw multiple glowing flowing sinus waves
        const width = canvas.width;
        const height = canvas.height;
        const sliceWidth = width / bufferLength;

        ctx.lineWidth = 2.5;
        ctx.lineCap = "round";

        // Draw background wave (ambient trail)
        ctx.beginPath();
        ctx.strokeStyle = "rgba(14, 165, 233, 0.15)"; // Light blue opacity
        let x = 0;
        for (let i = 0; i < bufferLength; i++) {
          const value = dataArray[i] / 255.0; // Normalized amplitude
          const y = height / 2 + Math.sin(i * 0.15 + Date.now() * 0.007) * (value * height * 0.45);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          x += sliceWidth;
        }
        ctx.stroke();

        // Draw main active glowing wave
        ctx.beginPath();
        ctx.strokeStyle = "rgba(14, 165, 233, 0.75)"; // sky blue
        ctx.shadowBlur = 8;
        ctx.shadowColor = "rgba(14, 165, 233, 0.5)";
        x = 0;
        for (let i = 0; i < bufferLength; i++) {
          const value = dataArray[i] / 255.0;
          const y = height / 2 + Math.sin(i * 0.25 + Date.now() * 0.012) * (value * height * 0.35);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          x += sliceWidth;
        }
        ctx.stroke();
        ctx.shadowBlur = 0; // Reset shadow for good performance code
      };

      draw();
    } catch (err) {
      console.warn("Visualizer failed to start, skipping waveform render:", err);
    }
  };

  const stopVisualizer = () => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
    }
    audioContextRef.current = null;
    analyserRef.current = null;
  };

  // Start recording voice
  const startRecording = async () => {
    maxSoundLevelRef.current = 0;
    audioChunksRef.current = [];
    setError(null);
    setDuration(0);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError("Microphone access is not supported by your current browser context. This often happens if the app is rendered in an iframe sandboxed environment. Please open this app in a new tab to grant microphone access.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setError("The MediaRecorder API is not available or supported in this browser. Please try using a modern browser like Chrome, Safari, or Firefox, or open this page in a new window/tab.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Determine robust supported audio format
      let mimeType = "audio/webm";
      if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
        mimeType = "audio/webm;codecs=opus";
      } else if (MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")) {
        mimeType = "audio/ogg;codecs=opus";
      } else if (MediaRecorder.isTypeSupported("audio/mp4")) {
        mimeType = "audio/mp4";
      }

      const mediaRecorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        const finalDuration = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));

        // Read blob as Base64 string for Gemini transfer
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = () => {
          const base64data = reader.result as string;
          // Extract plain base64 without prefix data:*;base64,
          const base64Clean = base64data.split(",")[1];
          const isSilent = maxSoundLevelRef.current < 25 || finalDuration <= 1.5;
          onRecordingComplete(base64Clean, mimeType, finalDuration, isSilent);
        };

        // Stop all track inputs to release microphone lights/permissions
        stream.getTracks().forEach((track) => track.stop());
      };

      // Start capture
      mediaRecorder.start(100); // chunk size time-slice MS
      startTimeRef.current = Date.now();
      setIsRecording(true);
      onRecordingStateChange?.(true);

      // Start drawing canvas wave
      startVisualizer(stream);

      // Start timer tick-up
      timerRef.current = setInterval(() => {
        setDuration((prev) => prev + 1);
      }, 1000);
    } catch (err: any) {
      console.error("Microphone access failed:", err);
      setError("Failed to gain microphone permissions. Please allow microphone access in your browser settings and try again.");
    }
  };

  // Stop recording voice
  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      onRecordingStateChange?.(false);
      stopVisualizer();
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  };

  // Helper formatting for timer duration (MM:SS)
  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remainingSecs = secs % 60;
    return `${mins.toString().padStart(2, "0")}:${remainingSecs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="flex flex-col items-center justify-center border border-neutral-100 bg-white p-6 rounded-2xl shadow-sm text-center">
      {/* Visual Oscilloscope Canvas container */}
      <div className="relative w-full h-24 mb-4 bg-neutral-900 rounded-xl overflow-hidden flex items-center justify-center">
        {!isRecording && !isProcessing && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-neutral-400 gap-1 font-display">
            <Volume2 size={24} className="text-neutral-500 animate-pulse" />
            <span className="text-xs">Microphone idle — ready for speech</span>
          </div>
        )}
        {isProcessing && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-cyan-950/65 text-cyan-200 z-10 gap-2 font-display">
            <Loader size={26} className="animate-spin text-cyan-400" />
            <span className="text-xs font-semibold tracking-wide">AI is analyzing vocal posture and transcript details...</span>
          </div>
        )}
        {/* Real Waveform Canvas */}
        <canvas
          ref={canvasRef}
          width={400}
          height={96}
          className={`w-full h-full transition-all duration-300 ${isRecording ? "opacity-100" : "opacity-30"}`}
        />
        {/* Pulsating recording dot */}
        {isRecording && (
          <div className="absolute top-3 left-3 flex items-center gap-1.5 bg-red-500/20 text-red-500 border border-red-500/30 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase animate-pulse">
            <span className="w-1.5 h-1.5 bg-red-600 rounded-full"></span> Live
          </div>
        )}
      </div>

      {/* Timer display */}
      <div className="mb-4">
        <span className="font-mono text-3xl font-bold text-neutral-800 tracking-tight">
          {formatTime(duration)}
        </span>
        <div className="text-[10px] uppercase font-bold text-neutral-400 font-display mt-0.5 tracking-wider">
          Duration Timer
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3 justify-center mb-2">
        {!isRecording ? (
          <button
            onClick={startRecording}
            disabled={isProcessing}
            className={`flex items-center gap-2 font-display font-semibold text-sm px-6 py-3 rounded-full transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 ${
              isProcessing 
                ? "bg-neutral-100 text-neutral-400 cursor-not-allowed" 
                : "bg-cyan-500 text-white hover:bg-cyan-600 focus:ring-cyan-400 shadow-sm shadow-cyan-400/20 active:translate-y-0.5"
            }`}
            id="start-record-btn"
          >
            <Mic size={16} />
            Start Spoken Answer
          </button>
        ) : (
          <button
            onClick={stopRecording}
            className="flex items-center gap-2 font-display font-semibold text-sm bg-red-500 hover:bg-red-600 text-white px-6 py-3 rounded-full transform transition focus:outline-none focus:ring-2 focus:ring-red-400 focus:ring-offset-2 animate-bounce active:translate-y-0.5 shadow-sm shadow-red-500/20"
            id="stop-record-btn"
          >
            <Square size={16} fill="white" />
            Stop & Submit Speech
          </button>
        )}
      </div>

      {/* Instructions label */}
      <p className="text-xs text-neutral-400 font-display mt-2 max-w-sm">
        {isRecording 
          ? "Speak loudly and clearly. Practice pausing intentionally instead of using 'um' or 'like'."
          : "Click 'Start Spoken Answer' and speak your answer directly. Complete in less than 3 minutes."
        }
      </p>

      {/* Error container */}
      {error && (
        <div className="mt-4 flex items-start gap-2 bg-red-50 border border-red-100 rounded-lg p-3 text-left">
          <AlertCircle className="text-red-500 shrink-0 mt-0.5" size={16} />
          <div className="text-xs text-red-700">
            <span className="font-bold">Device Error: </span>
            {error}
          </div>
        </div>
      )}
    </div>
  );
}
