import type { Metadata } from "next";

import ScreenRecorder from "./screen-recorder";

export const metadata: Metadata = {
  title: "Screen Recorder | Devly",
  description:
    "Record, trim, and export screen recordings privately in your browser.",
};

export default function ScreenRecorderPage() {
  return <ScreenRecorder />;
}
