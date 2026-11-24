import type { Metadata } from "next";
import { Grain } from "@/components/Grain";
import { LearnerProvider } from "@/components/learner/LearnerProvider";
import { LessonScreen } from "@/components/lesson/LessonScreen";
import data from "@/data/chips.json";

// One page per lesson, written out as files when the site is built. The course's length comes from
// the reference chips read off X Layer (npm run chips); a lesson added to the chain later gets its
// page at the next build.
export const dynamicParams = false;

export function generateStaticParams() {
  return data.chips.map((chip) => ({ place: String(chip.lesson) }));
}

export async function generateMetadata({ params }: { params: Promise<{ place: string }> }): Promise<Metadata> {
  const { place } = await params;
  const chip = data.chips.find((c) => String(c.lesson) === place);
  return {
    title: chip === undefined ? "Lesson" : `Lesson ${chip.lesson}: ${chip.name}`,
    description: chip === undefined ? undefined : `Build the ${chip.name} from NAND gates, tape it out on X Layer and have the chain grade it.`,
  };
}

export default async function LessonPage({ params }: { params: Promise<{ place: string }> }) {
  const { place } = await params;
  return (
    <LearnerProvider>
      <Grain />
      <LessonScreen place={Number(place)} />
    </LearnerProvider>
  );
}
