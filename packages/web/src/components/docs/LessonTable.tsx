"use client";

import { useEffect, useState } from "react";
import { formatEther } from "viem";
import { loadCourse, type CourseLesson } from "@/lib/course.ts";
import { lessonPath } from "@/lib/site.ts";

const tests = (l: CourseLesson) => {
  const unit = l.beats > 1 ? `${l.runs === 1 ? "run" : "runs"} of ${l.beats} beats` : l.runs === 1 ? "input" : "inputs";
  if (l.tests === 0) return `all ${l.runs} ${unit}`;
  return `${l.tests} of ${l.runs} ${unit}: ${l.fixedTests} chosen, ${l.tests - l.fixedTests} by block hash`;
};

/**
 * The course as the LessonBook and the Fab hold it right now, read when the page opens. Nothing in
 * this table is typed into the docs: a lesson added or replaced on chain shows here by itself.
 */
export function LessonTable() {
  const [course, setCourse] = useState<CourseLesson[] | "failed" | null>(null);

  useEffect(() => {
    let current = true;
    loadCourse().then(
      (c) => current && setCourse(c),
      () => current && setCourse("failed"),
    );
    return () => {
      current = false;
    };
  }, []);

  if (course === null) return <p className="docs-live">Reading the LessonBook on X Layer...</p>;
  if (course === "failed") return <p className="docs-live">X Layer did not answer just now, so the table cannot be shown. Reload the page to ask again.</p>;

  return (
    <div className="docs-lessons">
      <p className="docs-live is-open">
        <span className="docs-live-tag">Live from X Layer</span>
        {course.length} lessons, read from the LessonBook and the Fab a moment ago.
      </p>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Lesson</th>
            <th>Pins in / out</th>
            <th>Tests a chip must pass</th>
            <th>Most parts / gates / memory bits / reused chips</th>
            <th>Price</th>
          </tr>
        </thead>
        <tbody>
          {course.map((l) => (
            <tr key={l.id}>
              <td>{l.place}</td>
              <td>
                <a href={lessonPath(l.place)}>{l.name}</a>
              </td>
              <td>
                {l.nIn} / {l.nOut}
              </td>
              <td>{tests(l)}</td>
              <td>
                {l.maxParts} / {l.maxGates} / {l.maxStateBits} / {l.maxReuses}
              </td>
              <td>{l.priceWei === 0n ? "not on sale" : `${formatEther(l.priceWei)} OKB${l.free ? ", or free" : ""}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
