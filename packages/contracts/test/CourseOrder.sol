// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {LessonBook} from "../src/LessonBook.sol";
import {Course} from "../script/course/Course.sol";

/// Where each lesson of the course lives in a LessonBook. Lessons 1 to 11 keep their ids. Lessons 12
/// to 16 keep theirs until the course revision retires lesson 12. After that each one is found by
/// following the course in order: the first live lesson after the one before it that has the course
/// lesson's name and requires exactly that one.
library CourseOrder {
    error CourseLessonNotFound(uint256 courseLesson);

    /// The lesson id of course lesson k at ids[k], for k from 1 to 16.
    function lessonIds(LessonBook book) internal view returns (uint256[17] memory ids) {
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            ids[k] = k;
        }
        uint256 count = book.lessonCount();
        if (count < Course.REVISED_FIRST || !book.lesson(Course.REVISED_FIRST).retired) return ids;
        for (uint256 k = Course.REVISED_FIRST; k <= Course.LESSONS; ++k) {
            uint256 found = 0;
            for (uint256 id = ids[k - 1] + 1; id <= count && found == 0; ++id) {
                if (_follows(book, id, ids[k - 1], k)) found = id;
            }
            if (found == 0) revert CourseLessonNotFound(k);
            ids[k] = found;
        }
    }

    function _follows(LessonBook book, uint256 id, uint256 previous, uint256 courseLesson) private view returns (bool) {
        if (book.lesson(id).retired) return false;
        uint256[] memory required = book.requiredLessons(id);
        return required.length == 1 && required[0] == previous
            && keccak256(bytes(book.nameOf(id))) == keccak256(bytes(Course.name(courseLesson)));
    }
}
