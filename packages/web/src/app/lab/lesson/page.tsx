import type { Metadata } from "next";
import { Grain } from "@/components/Grain";
import { LearnerProvider } from "@/components/learner/LearnerProvider";
import { LessonScreen } from "@/components/lesson/LessonScreen";

// The lesson screen under review. Add ?n=3 to the address to open another lesson of the course.
export const metadata: Metadata = {
  title: "Lab: lesson",
  robots: { index: false, follow: false },
};

export default function LabLesson() {
  return (
    <LearnerProvider>
      <Grain />
      <LessonScreen />
    </LearnerProvider>
  );
}
