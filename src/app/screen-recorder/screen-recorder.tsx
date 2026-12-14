"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  AlertCircle,
  Check,
  CircleHelp,
  Download,
  Mic,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Square,
  Video,
  VolumeX,
} from "lucide-react";
import Link from "next/link";

type RecorderPhase =
  | "idle"
  | "requesting"
  | "recording"
  | "paused"
  | "processing"
  | "ready"
  | "error";

type DocumentPictureInPicture = {
  requestWindow: (options?: {
    width?: number;
    height?: number;
  }) => Promise<Window>;
};

type PictureInPictureControls = {
  togglePause: () => void;
  stop: () => void;
};

const RECORDER_MIME_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];

function getSupportedMimeType(): string | undefined {
  return RECORDER_MIME_TYPES.find((type) =>
    MediaRecorder.isTypeSupported(type)
  );
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(
    remainder
  ).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getCaptureError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return "Screen sharing was cancelled or permission was denied. Allow sharing in your browser and try again.";
    }

    if (error.name === "NotFoundError") {
      return "No screen, window, or tab is available to share.";
    }

    if (error.name === "NotReadableError") {
      return "The selected screen could not be captured. Close any application that may be using it and try again.";
    }

    if (error.name === "OverconstrainedError") {
      return "Your browser could not satisfy the requested capture settings. Try sharing without system audio.";
    }

    return `Screen recording could not start: ${error.message}`;
  }

  return "Screen recording could not start. Check your browser permissions and try again.";
}

function getMicrophoneError(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotFoundError") {
    return "No microphone was found. Connect a microphone or turn off the microphone option.";
  }

  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Microphone permission was denied. Allow microphone access or turn off the microphone option.";
  }

  return "The microphone could not be started. Check the device and browser permissions.";
}

export default function ScreenRecorder() {
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [systemAudio, setSystemAudio] = useState(true);
  const [microphone, setMicrophone] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [exportBlob, setExportBlob] = useState<Blob | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [trimStartInput, setTrimStartInput] = useState("0");
  const [trimEndInput, setTrimEndInput] = useState("0");
  const [muteExport, setMuteExport] = useState(false);
  const [editingSupported, setEditingSupported] = useState(false);
  const [hasSystemAudio, setHasSystemAudio] = useState(false);
  const [hasMicrophoneAudio, setHasMicrophoneAudio] = useState(false);
  const [selectionPreviewing, setSelectionPreviewing] = useState(false);
  const [pictureInPictureOpen, setPictureInPictureOpen] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const chunksRef = useRef<Blob[]>([]);
  const elapsedSecondsRef = useRef(0);
  const discardRef = useRef(false);
  const failureRef = useRef("");
  const mountedRef = useRef(false);
  const previewRef = useRef<HTMLVideoElement>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const pipStatusRef = useRef<HTMLElement | null>(null);
  const pipActionRef = useRef<HTMLButtonElement | null>(null);
  const selectionEndRef = useRef(0);
  const pipControlsRef = useRef<PictureInPictureControls>({
    togglePause: () => undefined,
    stop: () => undefined,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (phase !== "recording") {
      return;
    }

    const timer = window.setInterval(() => {
      elapsedSecondsRef.current += 1;
      setElapsedSeconds(elapsedSecondsRef.current);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    selectionEndRef.current = trimEnd;
  }, [trimEnd]);

  useEffect(
    () => () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    },
    [previewUrl]
  );

  useEffect(() => {
    if (!pipWindowRef.current) {
      return;
    }

    if (pipStatusRef.current) {
      pipStatusRef.current.textContent =
        `${phase === "paused" ? "Paused" : "Recording"} · ${formatTime(elapsedSeconds)}`;
    }

    if (pipActionRef.current) {
      pipActionRef.current.textContent =
        phase === "paused" ? "Resume" : "Pause";
    }
  }, [elapsedSeconds, phase]);

  const releaseStreams = useCallback(() => {
    for (const stream of streamsRef.current) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }

    streamsRef.current = [];
  }, []);

  const closePictureInPicture = useCallback(() => {
    const pipWindow = pipWindowRef.current;
    pipWindowRef.current = null;
    pipStatusRef.current = null;
    pipActionRef.current = null;

    if (pipWindow && !pipWindow.closed) {
      pipWindow.close();
    }
  }, []);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;

    if (!recorder || recorder.state === "inactive") {
      releaseStreams();
      return;
    }

    if (recorder.state === "paused") {
      recorder.resume();
    }

    recorder.stop();
  }, [releaseStreams]);

  const togglePause = useCallback(() => {
    const recorder = recorderRef.current;

    if (!recorder || phase === "processing") {
      return;
    }

    if (recorder.state === "recording") {
      recorder.pause();
      setPhase("paused");
    } else if (recorder.state === "paused") {
      recorder.resume();
      setPhase("recording");
    }
  }, [phase]);

  useEffect(() => {
    pipControlsRef.current = {
      togglePause,
      stop: stopRecording,
    };
  }, [stopRecording, togglePause]);

  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      }

      releaseStreams();
      closePictureInPicture();
    };
  }, [closePictureInPicture, releaseStreams]);

  const startRecording = async () => {
    setErrorMessage("");
    setPhase("requesting");
    setEditingSupported(
      typeof MediaRecorder !== "undefined" &&
        typeof HTMLCanvasElement !== "undefined" &&
        "captureStream" in HTMLCanvasElement.prototype
    );
    setRecordedBlob(null);
    setPreviewUrl("");
    setExportBlob(null);
    setEditingSupported(
      typeof Worker !== "undefined" && typeof WebAssembly !== "undefined"
    );
    elapsedSecondsRef.current = 0;
    setElapsedSeconds(0);
    setHasSystemAudio(false);
    setHasMicrophoneAudio(false);
    discardRef.current = false;
    failureRef.current = "";
    chunksRef.current = [];

    if (
      !navigator.mediaDevices?.getDisplayMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMessage(
        "This browser does not support screen recording. Use a recent version of Chrome, Edge, or Firefox."
      );
      setPhase("error");
      return;
    }

    let displayStream: MediaStream;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: systemAudio,
      });
      streamsRef.current = [displayStream];
    } catch (error) {
      setErrorMessage(getCaptureError(error));
      setPhase("error");
      return;
    }

    let microphoneStream: MediaStream | null = null;
    if (microphone) {
      try {
        microphoneStream =
          await navigator.mediaDevices.getUserMedia({ audio: true });
        streamsRef.current.push(microphoneStream);
      } catch (error) {
        releaseStreams();
        setErrorMessage(getMicrophoneError(error));
        setPhase("error");
        return;
      }
    }

    const audioTracks = [
      ...displayStream.getAudioTracks(),
      ...(microphoneStream?.getAudioTracks() ?? []),
    ];
    const recordingStream = new MediaStream([
      ...displayStream.getVideoTracks(),
      ...audioTracks,
    ]);
    setHasSystemAudio(displayStream.getAudioTracks().length > 0);
    setHasMicrophoneAudio(
      (microphoneStream?.getAudioTracks().length ?? 0) > 0
    );

    try {
      const mimeType = getSupportedMimeType();
      const recorder = new MediaRecorder(
        recordingStream,
        mimeType ? { mimeType } : undefined
      );
      recorderRef.current = recorder;
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      recorder.onerror = () => {
        failureRef.current =
          "A recording error occurred. Your browser may not support this capture format.";
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
      };
      recorder.onstop = () => {
        releaseStreams();
        closePictureInPicture();
        if (mountedRef.current) {
          setPictureInPictureOpen(false);
        }

        if (discardRef.current) {
          chunksRef.current = [];
          recorderRef.current = null;
          if (!mountedRef.current) {
            return;
          }
          setRecordedBlob(null);
          setPreviewUrl("");
          setPhase("idle");
          return;
        }

        if (!mountedRef.current) {
          chunksRef.current = [];
          recorderRef.current = null;
          return;
        }

        if (failureRef.current) {
          setErrorMessage(failureRef.current);
          setPhase("error");
          recorderRef.current = null;
          return;
        }

        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "video/webm",
        });
        chunksRef.current = [];
        recorderRef.current = null;

        if (blob.size === 0) {
          setErrorMessage(
            "The recording was empty. Try sharing a different screen or window."
          );
          setPhase("error");
          return;
        }

        const duration = Math.max(1, elapsedSecondsRef.current);
        setRecordedBlob(blob);
        setPreviewUrl(URL.createObjectURL(blob));
        setTrimStart(0);
        setTrimEnd(duration);
        setTrimStartInput("0");
        setTrimEndInput(String(duration));
        setPhase("ready");
      };

      for (const track of displayStream.getVideoTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (recorder.state !== "inactive") {
              recorder.stop();
            }
          },
          { once: true }
        );
      }

      recorder.start(1000);
      setPhase("recording");
    } catch (error) {
      releaseStreams();
      setErrorMessage(getCaptureError(error));
      setPhase("error");
    }
  };

  const discardRecording = () => {
    discardRef.current = true;
    setErrorMessage("");
    stopRecording();
  };

  const openFloatingControls = async () => {
    const pipApi = (
      window as Window & {
        documentPictureInPicture?: DocumentPictureInPicture;
      }
    ).documentPictureInPicture;

    if (!pipApi) {
      return;
    }

    try {
      const pipWindow = await pipApi.requestWindow({
        width: 280,
        height: 150,
      });
      pipWindowRef.current = pipWindow;
      setPictureInPictureOpen(true);

      const style = pipWindow.document.createElement("style");
      style.textContent =
        "body{margin:0;padding:16px;background:#08090c;color:#ededed;font:13px Arial,sans-serif}main{border:1px solid #ffffff18;background:#ffffff08;border-radius:14px;padding:14px}p{color:#a3a3a3;margin:10px 0 14px}button{border:1px solid #ffffff20;background:#ffffff0b;color:#fff;border-radius:8px;padding:8px 10px;margin-right:8px;cursor:pointer}button:focus-visible{outline:2px solid #a78bfa}";
      pipWindow.document.head.append(style);

      const main = pipWindow.document.createElement("main");
      const title = pipWindow.document.createElement("strong");
      title.textContent = "Devly · Screen Recorder";
      const status = pipWindow.document.createElement("p");
      status.textContent = `Recording · ${formatTime(elapsedSeconds)}`;
      const pauseButton = pipWindow.document.createElement("button");
      pauseButton.type = "button";
      pauseButton.textContent = "Pause";
      const stopButton = pipWindow.document.createElement("button");
      stopButton.type = "button";
      stopButton.textContent = "Stop";
      pauseButton.addEventListener("click", () =>
        pipControlsRef.current.togglePause()
      );
      stopButton.addEventListener("click", () =>
        pipControlsRef.current.stop()
      );
      main.append(title, status, pauseButton, stopButton);
      pipWindow.document.body.replaceChildren(main);
      pipStatusRef.current = status;
      pipActionRef.current = pauseButton;
      pipWindow.addEventListener(
        "pagehide",
        () => {
          pipWindowRef.current = null;
          pipStatusRef.current = null;
          pipActionRef.current = null;
          if (mountedRef.current) {
            setPictureInPictureOpen(false);
          }
        },
        { once: true }
      );
    } catch {
      setErrorMessage(
        "The floating control window could not open. You can continue using the controls on this page."
      );
    }
  };

  const previewSelection = async () => {
    const video = previewRef.current;
    if (!video || trimEnd <= trimStart) {
      return;
    }

    setSelectionPreviewing(true);
    try {
      if (Math.abs(video.currentTime - trimStart) > 0.01) {
        await new Promise<void>((resolve, reject) => {
          video.onseeked = () => resolve();
          video.onerror = () =>
            reject(new Error("Could not seek to the selected preview point."));
          video.currentTime = trimStart;
        });
      }

      await video.play();
    } catch {
      setSelectionPreviewing(false);
      setErrorMessage(
        "Preview playback could not start. Use the video player controls to try again."
      );
    }
  };

  const exportEditedVideo = async () => {
    if (!recordedBlob || !previewUrl || !editingSupported) {
      return;
    }

    if (
      !trimRangeValid ||
      trimStart < 0 ||
      trimEnd > elapsedSeconds ||
      trimEnd <= trimStart
    ) {
      setErrorMessage("Choose a valid trim range before exporting.");
      return;
    }

    setErrorMessage("");
    setPhase("processing");
    setExportBlob(null);

    const video = document.createElement("video");
    video.playsInline = true;
    video.preload = "auto";
    video.style.cssText =
      "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0";

    let audioContext: AudioContext | null = null;
    let canvasStream: MediaStream | null = null;
    let animationFrame = 0;
    let outputRecorder: MediaRecorder | null = null;
    let exportResult: Promise<Blob> | null = null;

    try {
      const metadataReady = new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () =>
          reject(new Error("The recorded video could not be opened."));
      });
      video.src = previewUrl;
      document.body.append(video);
      await metadataReady;

      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext("2d");
      canvasStream = canvas.captureStream(30);
      const exportTracks = [...canvasStream.getVideoTracks()];
      let includeAudio = false;

      if (!muteExport && (hasSystemAudio || hasMicrophoneAudio)) {
        if (typeof AudioContext === "undefined") {
          throw new Error(
            "This browser cannot process audio for an edited export. Turn on “Mute audio” or download the original recording."
          );
        }

        audioContext = new AudioContext();
        const source = audioContext.createMediaElementSource(video);
        const destination = audioContext.createMediaStreamDestination();
        source.connect(destination);
        await audioContext.resume();
        exportTracks.push(...destination.stream.getAudioTracks());
        includeAudio = true;
      }

      if (!context || canvas.width === 0 || canvas.height === 0) {
        throw new Error(
          "This recording has no video frames available for editing."
        );
      }

      const mimeType = getSupportedMimeType();
      outputRecorder = new MediaRecorder(
        new MediaStream(exportTracks),
        mimeType ? { mimeType } : undefined
      );
      const outputChunks: Blob[] = [];

      exportResult = new Promise<Blob>((resolve, reject) => {
        outputRecorder!.ondataavailable = (event: BlobEvent) => {
          if (event.data.size > 0) {
            outputChunks.push(event.data);
          }
        };
        outputRecorder!.onerror = () =>
          reject(new Error("The edited video could not be encoded."));
        outputRecorder!.onstop = () => {
          const blob = new Blob(outputChunks, {
            type: outputRecorder?.mimeType || "video/webm",
          });
          if (blob.size === 0) {
            reject(new Error("The edited export was empty."));
          } else {
            resolve(blob);
          }
        };
      });

      video.ontimeupdate = () => {
        if (video.currentTime >= trimEnd) {
          video.pause();
          if (outputRecorder?.state !== "inactive") {
            outputRecorder?.stop();
          }
        }
      };

      const drawFrame = () => {
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
        }
        if (video.currentTime >= trimEnd || video.ended || video.paused) {
          if (outputRecorder?.state !== "inactive") {
            outputRecorder?.stop();
          }
          return;
        }
        animationFrame = window.requestAnimationFrame(drawFrame);
      };

      if (trimStart > 0) {
        await new Promise<void>((resolve, reject) => {
          video.onseeked = () => resolve();
          video.onerror = () =>
            reject(new Error("Could not seek to the selected trim point."));
          video.currentTime = trimStart;
        });
      } else if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () =>
            reject(new Error("The recorded video has no playable frames."));
        });
      }

      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      outputRecorder.start(250);
      await video.play();
      animationFrame = window.requestAnimationFrame(drawFrame);

      const resultBlob = await exportResult;
      setExportBlob(resultBlob);
      setPhase("ready");
      if (!includeAudio && !muteExport) {
        setErrorMessage(
          "The source recording had no captured audio tracks; the exported video is silent."
        );
      }
    } catch (error) {
      if (outputRecorder && outputRecorder.state !== "inactive") {
        outputRecorder.stop();
      }
      await exportResult?.catch(() => undefined);
      setPhase("ready");
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "The edited video could not be exported. Download the original recording instead."
      );
    } finally {
      window.cancelAnimationFrame(animationFrame);
      for (const track of canvasStream?.getTracks() ?? []) {
        track.stop();
      }
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
      if (audioContext) {
        await audioContext.close();
      }
    }
  };

  const downloadRecording = () => {
    const blob = exportBlob ?? recordedBlob;
    if (!blob) {
      return;
    }

    const extension = blob.type.includes("mp4") ? "mp4" : "webm";
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `screen-recording.${extension}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleTrimStartChange = (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const value = event.target.value;
    setTrimStartInput(value);

    if (/^\d+(?:\.\d+)?$/.test(value)) {
      const seconds = Number(value);
      if (seconds >= 0 && seconds < trimEnd && seconds <= elapsedSeconds) {
        setTrimStart(seconds);
        setExportBlob(null);
      }
    } else if (value === "") {
      setExportBlob(null);
    }
  };

  const handleTrimEndChange = (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const value = event.target.value;
    setTrimEndInput(value);

    if (/^\d+(?:\.\d+)?$/.test(value)) {
      const seconds = Number(value);
      if (seconds > trimStart && seconds <= elapsedSeconds) {
        setTrimEnd(seconds);
        setExportBlob(null);
      }
    } else if (value === "") {
      setExportBlob(null);
    }
  };

  const isRecording = phase === "recording" || phase === "paused";
  const canFloat = Boolean(
    typeof window !== "undefined" &&
      (
        window as Window & {
          documentPictureInPicture?: DocumentPictureInPicture;
        }
      ).documentPictureInPicture
  );
  const currentBlob = exportBlob ?? recordedBlob;
  const needsExport = Boolean(
    muteExport || trimStart > 0 || trimEnd < elapsedSeconds
  );
  const trimStartValid =
    /^\d+(?:\.\d+)?$/.test(trimStartInput) &&
    Number(trimStartInput) >= 0 &&
    Number(trimStartInput) < trimEnd &&
    Number(trimStartInput) <= elapsedSeconds;
  const trimEndValid =
    /^\d+(?:\.\d+)?$/.test(trimEndInput) &&
    Number(trimEndInput) > trimStart &&
    Number(trimEndInput) <= elapsedSeconds;
  const trimRangeValid = trimStartValid && trimEndValid;
  const buttonClass =
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#08090c] text-white">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute left-1/2 top-[-220px] h-[420px] w-[700px] -translate-x-1/2 rounded-full bg-violet-500/[0.07] blur-[120px]" />
        <div className="absolute bottom-[-200px] right-[-100px] h-[400px] w-[400px] rounded-full bg-blue-500/[0.04] blur-[120px]" />
      </div>

      <div className="relative mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <header className="mb-12">
          <Link
            href="/"
            className="text-[10px] text-neutral-500 transition hover:text-violet-300"
          >
            Devly <span className="px-1 text-neutral-700">/</span> Screen
            Recorder
          </Link>
          <div className="mt-8 flex flex-wrap items-end justify-between gap-5">
            <div>
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.025] px-3 py-1.5 text-[10px] text-neutral-500">
                <Video size={12} className="text-violet-400" />
                Browser-based · private by design
              </div>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Screen Recorder
              </h1>
              <p className="mt-2 max-w-xl text-xs leading-5 text-neutral-500">
                Capture a screen, window, or tab, then trim and export your
                recording right here.
              </p>
            </div>
            {isRecording && (
              <div
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#111217]/80 px-4 py-3 shadow-2xl shadow-black/30 backdrop-blur-xl"
                role="status"
                aria-live="polite"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === "recording"
                      ? "animate-pulse bg-red-500"
                      : "bg-amber-400"
                  }`}
                />
                <span className="text-[10px] font-semibold tracking-[0.16em] text-neutral-300">
                  {phase === "paused" ? "PAUSED" : "REC"}
                </span>
                <span className="font-mono text-sm tabular-nums text-white">
                  {formatTime(elapsedSeconds)}
                </span>
              </div>
            )}
          </div>
        </header>

        <section className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5 backdrop-blur-xl sm:p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-400/10 text-violet-300">
                <Radio size={17} />
              </div>
              <div>
                <h2 className="text-sm font-medium text-neutral-100">
                  Capture source
                </h2>
                <p className="mt-1 text-[10px] leading-5 text-neutral-500">
                  Your browser opens its own picker. Choose a screen, app
                  window, or browser tab there.
                </p>
              </div>
            </div>

            <div className="mt-6 space-y-3">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.07] bg-black/10 p-3.5 transition hover:border-violet-400/20">
                <input
                  type="checkbox"
                  checked={systemAudio}
                  onChange={(event) => setSystemAudio(event.target.checked)}
                  disabled={isRecording || phase === "requesting"}
                  className="mt-0.5 accent-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                />
                <span>
                  <span className="block text-xs text-neutral-200">
                    Include shared audio
                  </span>
                  <span className="mt-1 block text-[10px] leading-4 text-neutral-600">
                    Available only for some sources and browsers. The browser
                    may ask again in its picker.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/[0.07] bg-black/10 p-3.5 transition hover:border-violet-400/20">
                <input
                  type="checkbox"
                  checked={microphone}
                  onChange={(event) => setMicrophone(event.target.checked)}
                  disabled={isRecording || phase === "requesting"}
                  className="mt-0.5 accent-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                />
                <span className="flex-1">
                  <span className="flex items-center gap-2 text-xs text-neutral-200">
                    <Mic size={13} className="text-neutral-500" />
                    Record microphone
                  </span>
                  <span className="mt-1 block text-[10px] leading-4 text-neutral-600">
                    A separate browser permission is required.
                  </span>
                </span>
              </label>
            </div>

            {phase === "idle" || phase === "error" ? (
              <button
                type="button"
                onClick={startRecording}
                className={`${buttonClass} mt-5 border-violet-400/20 bg-violet-500/10 text-violet-200 hover:bg-violet-500/15`}
              >
                <Video size={14} />
                Start recording
              </button>
            ) : null}

            {phase === "requesting" && (
              <div
                className="mt-5 inline-flex items-center gap-2 text-xs text-neutral-400"
                role="status"
                aria-live="polite"
              >
                <span className="h-3 w-3 animate-spin rounded-full border border-violet-300/30 border-t-violet-300" />
                Waiting for the browser sharing picker…
              </div>
            )}

            {isRecording && (
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={togglePause}
                  className={`${buttonClass} border-white/10 bg-white/[0.04] text-neutral-200 hover:bg-white/[0.08]`}
                >
                  {phase === "paused" ? (
                    <Play size={14} />
                  ) : (
                    <Pause size={14} />
                  )}
                  {phase === "paused" ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  onClick={stopRecording}
                  className={`${buttonClass} border-red-400/20 bg-red-500/10 text-red-200 hover:bg-red-500/15`}
                >
                  <Square size={12} />
                  Stop &amp; keep
                </button>
                <button
                  type="button"
                  onClick={discardRecording}
                  className={`${buttonClass} border-white/[0.07] bg-transparent text-neutral-500 hover:text-neutral-200`}
                >
                  <RotateCcw size={13} />
                  Discard
                </button>
                {canFloat && !pictureInPictureOpen && (
                  <button
                    type="button"
                    onClick={openFloatingControls}
                    className={`${buttonClass} border-white/[0.07] bg-transparent text-neutral-500 hover:text-neutral-200`}
                    aria-label="Open floating recording controls"
                  >
                    <CircleHelp size={13} />
                    Floating controls
                  </button>
                )}
              </div>
            )}

            {(hasSystemAudio || hasMicrophoneAudio) && isRecording && (
              <p className="mt-3 text-[10px] text-neutral-500">
                Capturing:{" "}
                {[
                  hasSystemAudio ? "shared audio" : null,
                  hasMicrophoneAudio ? "microphone" : null,
                ]
                  .filter(Boolean)
                  .join(" and ")}
                .
              </p>
            )}

            <div className="mt-6 flex items-start gap-2 border-t border-white/[0.06] pt-4 text-[10px] leading-5 text-neutral-600">
              <ShieldCheck
                size={13}
                className="mt-0.5 shrink-0 text-emerald-400/70"
              />
              <p>
                Recording and editing happen locally in this browser. Devly
                does not upload your screen or audio. Browser capture
                permissions and audio availability vary by browser.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5 backdrop-blur-xl sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.04] text-neutral-400">
                <Scissors size={16} />
              </div>
              <div>
                <h2 className="text-sm font-medium text-neutral-100">
                  Edit recording
                </h2>
                <p className="mt-1 text-[10px] text-neutral-600">
                  Trim and mute are rendered into the exported video.
                </p>
              </div>
            </div>

            {recordedBlob && previewUrl ? (
              <div className="mt-5">
                <video
                  ref={previewRef}
                  src={previewUrl}
                  controls
                  onTimeUpdate={(event) => {
                    if (
                      selectionPreviewing &&
                      event.currentTarget.currentTime >=
                        selectionEndRef.current
                    ) {
                      event.currentTarget.pause();
                      setSelectionPreviewing(false);
                    }
                  }}
                  onPause={() => setSelectionPreviewing(false)}
                  className="aspect-video w-full rounded-xl border border-white/[0.08] bg-black object-contain"
                  aria-label="Recorded video preview"
                >
                  Your browser cannot play this recording.
                </video>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <label className="text-[10px] text-neutral-500">
                    Start (seconds)
                    <input
                      type="text"
                      inputMode="decimal"
                      pattern="[0-9]+([.][0-9]+)?"
                      value={trimStartInput}
                      onChange={handleTrimStartChange}
                      disabled={!editingSupported || phase === "processing"}
                      aria-invalid={!trimStartValid}
                      aria-describedby="trim-start-error"
                      className="mt-1.5 block h-10 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 text-xs text-neutral-200 outline-none focus:border-violet-400/40 focus:ring-2 focus:ring-violet-400/20 disabled:opacity-50"
                    />
                    {!trimStartValid && (
                      <span
                        id="trim-start-error"
                        className="mt-1 block text-[9px] text-amber-200/80"
                      >
                        Enter a number from 0 up to (but not including) the end time.
                      </span>
                    )}
                  </label>
                  <label className="text-[10px] text-neutral-500">
                    End (seconds)
                    <input
                      type="text"
                      inputMode="decimal"
                      pattern="[0-9]+([.][0-9]+)?"
                      value={trimEndInput}
                      onChange={handleTrimEndChange}
                      disabled={!editingSupported || phase === "processing"}
                      aria-invalid={!trimEndValid}
                      aria-describedby="trim-end-error"
                      className="mt-1.5 block h-10 w-full rounded-lg border border-white/[0.08] bg-black/20 px-3 text-xs text-neutral-200 outline-none focus:border-violet-400/40 focus:ring-2 focus:ring-violet-400/20 disabled:opacity-50"
                    />
                    {!trimEndValid && (
                      <span
                        id="trim-end-error"
                        className="mt-1 block text-[9px] text-amber-200/80"
                      >
                        Enter a number greater than the start and no more than {elapsedSeconds}.
                      </span>
                    )}
                  </label>
                </div>

                <button
                  type="button"
                  onClick={previewSelection}
                  disabled={
                    !editingSupported ||
                    !trimRangeValid ||
                    phase === "processing"
                  }
                  className={`${buttonClass} mt-3 min-h-9 border-white/[0.08] bg-white/[0.03] px-3 text-[10px] text-neutral-300 hover:bg-white/[0.06]`}
                >
                  <Play size={12} />
                  Preview selection
                </button>

                <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-lg border border-white/[0.06] bg-black/10 p-3 text-[10px] text-neutral-300">
                  <input
                    type="checkbox"
                    checked={muteExport}
                    onChange={(event) => {
                      setMuteExport(event.target.checked);
                      setExportBlob(null);
                    }}
                    disabled={!editingSupported || phase === "processing"}
                    className="accent-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  />
                  <VolumeX size={13} className="text-neutral-500" />
                  Mute audio in exported video
                </label>

                {!editingSupported && (
                  <p className="mt-3 text-[10px] leading-4 text-amber-200/70">
                    This browser cannot render edited video here. You can
                    still preview and download the original.
                  </p>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
                  <p className="text-[10px] text-neutral-600">
                    {formatTime(elapsedSeconds)} · {formatBytes(currentBlob?.size ?? 0)} ·{" "}
                    {recordedBlob.type.includes("mp4") ? "MP4" : "WebM"}
                  </p>
                  <div className="flex gap-2">
                    {needsExport && editingSupported && (
                      <button
                        type="button"
                        onClick={exportEditedVideo}
                        disabled={!trimRangeValid || phase === "processing"}
                        className={`${buttonClass} min-h-9 border-white/[0.08] bg-white/[0.04] px-3 text-[10px] text-neutral-200 hover:bg-white/[0.08]`}
                      >
                        {phase === "processing" ? (
                          <span className="h-3 w-3 animate-spin rounded-full border border-neutral-300/30 border-t-neutral-200" />
                        ) : (
                          <Check size={12} />
                        )}
                        {phase === "processing"
                          ? "Rendering…"
                          : "Render edits"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={downloadRecording}
                      disabled={!currentBlob || phase === "processing"}
                      className={`${buttonClass} min-h-9 border-violet-400/20 bg-violet-500/10 px-3 text-[10px] text-violet-200 hover:bg-violet-500/15`}
                    >
                      <Download size={13} />
                      {phase === "processing"
                        ? "Rendering…"
                        : exportBlob
                          ? "Download edited"
                          : "Download"}
                    </button>
                  </div>
                </div>
                {needsExport && !exportBlob && (
                  <p className="mt-2 text-[9px] leading-4 text-neutral-600">
                    Render edits before downloading to apply the selected
                    trim and audio setting.
                  </p>
                )}
                {!editingSupported && (
                  <p className="mt-2 text-[9px] leading-4 text-amber-200/70">
                    This browser cannot render edited video here. You can
                    still preview and download the original.
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-5 flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-black/10 px-6 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.04] text-neutral-600">
                  <Video size={17} />
                </div>
                <p className="mt-3 text-xs text-neutral-400">
                  Your recording preview will appear here
                </p>
                <p className="mt-1 max-w-xs text-[10px] leading-4 text-neutral-600">
                  Stop a recording to preview it, choose a trim range, mute
                  audio, and export a new video.
                </p>
              </div>
            )}
          </div>
        </section>

        {errorMessage && (
          <div
            className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300/15 bg-amber-300/[0.04] px-4 py-3 text-[11px] leading-5 text-amber-100/80"
            role="alert"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <p>{errorMessage}</p>
          </div>
        )}

        {phase === "ready" && recordedBlob && (
          <div className="mt-4 flex items-center gap-2 text-[10px] text-emerald-300/70">
            <Check size={13} />
            Recording ready. Preview and edit it above, or download the original.
          </div>
        )}
      </div>
    </main>
  );
}
