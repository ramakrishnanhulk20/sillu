import type { Metadata } from "next";
import { CourseScreen } from "@/components/course/CourseScreen";
import { Footer } from "@/components/Footer";
import { Grain } from "@/components/Grain";
import { LearnerProvider } from "@/components/learner/LearnerProvider";

export const metadata: Metadata = {
  title: "The course",
  description: "Sixteen lessons from one NAND gate to a working computer. Every lesson ends with a chip of your own on X Layer.",
};

export default function CoursePage() {
  return (
    <LearnerProvider>
      <Grain />
      <CourseScreen />
      <Footer />
    </LearnerProvider>
  );
}
