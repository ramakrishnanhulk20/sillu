// Audit proof: the lessons stored in the live LessonBook equal the course data in script/course/Course.sol,
// byte for byte, and the live wiring of the five contracts is what the packet says. Read-only against a fork.
// Lessons 1 to 16 are checked as they went live; once the course revision is on chain, lessons 12 to 16 must
// be retired with nothing else changed, and the five lessons that replace them must equal Course.revisedLesson,
// in order, each requiring the one before it. One test also rehearses the revision on the fork and checks again.
// Not covered: whether Course.sol's own models are the intended answers (that is the operator's duty, L1).
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {AttackFixture} from "../attack/AttackFixture.t.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Course} from "../../script/course/Course.sol";

contract LiveCourseAuditTest is AttackFixture {
    function setUp() public {
        _enterFork();
    }

    function test_Live_LessonsEqualCourseData() public {
        _checkLessons();
    }

    function test_Live_Wiring() public view {
        _checkWiring();
    }

    function test_Live_LessonsAndWiringAfterTheRevision() public {
        _reviseLiveCourse();
        _checkLessons();
        _checkWiring();
    }

    /// Print the allowance share per lesson, so the margin against the dearest measured cold beat can be read.
    function test_Live_AllowanceTable() public {
        for (uint256 k = 1; k <= book.lessonCount(); ++k) {
            LessonBook.Lesson memory l = book.lesson(k);
            emit log_named_uint(string.concat("lesson ", vm.toString(k), " gasPerBeat"), l.gasPerBeat);
        }
    }

    function _checkLessons() internal {
        bool revised = book.lesson(Course.REVISED_FIRST).retired;
        if (!revised) assertEq(book.lessonCount(), Course.LESSONS, "16 lessons before the revision");
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory want, bytes memory tests) = Course.lesson(k);
            want.retired = revised && k >= Course.REVISED_FIRST;
            LessonBook.Lesson memory got = book.lesson(k);
            assertEq(abi.encode(got), abi.encode(want), string.concat("lesson struct ", vm.toString(k)));
            assertEq(book.rowsOf(k), tests, string.concat("tests ", vm.toString(k)));
            assertEq(book.nameOf(k), Course.name(k), "name");
            assertEq(abi.encode(book.requiredLessons(k)), abi.encode(Course.requiredLessons(k)), "required");
        }
        if (!revised) return;

        assertGe(book.lessonCount(), Course.LESSONS + Course.REVISED_LESSONS, "the five new lessons");
        uint256 previous = Course.REVISED_FIRST - 1;
        uint256[5] memory ids = _reviseLiveCourse();
        for (uint256 i = 0; i < Course.REVISED_LESSONS; ++i) {
            uint256 k = Course.REVISED_FIRST + i;
            (LessonBook.Lesson memory want, bytes memory tests) = Course.revisedLesson(k);
            assertEq(abi.encode(book.lesson(ids[i])), abi.encode(want), string.concat("new lesson struct ", vm.toString(k)));
            assertEq(book.rowsOf(ids[i]), tests, string.concat("new tests ", vm.toString(k)));
            assertEq(book.nameOf(ids[i]), Course.name(k), "new name");
            uint256[] memory required = book.requiredLessons(ids[i]);
            assertEq(required.length, 1, "one required lesson");
            assertEq(required[0], previous, "requires the lesson before it");
            assertEq(fab.priceOf(ids[i]), Course.REVISION_PRICE, "price");
            previous = ids[i];
        }
        assertEq(fab.maxBemPerChip(), Course.REVISION_MAX_BEM_PER_CHIP, "BEM ceiling");
    }

    function _checkWiring() internal view {
        assertEq(address(fab.grader()), address(grader));
        assertEq(grader.fab(), address(fab));
        assertEq(address(grader.credential()), address(credential));
        assertEq(credential.grader(), address(grader));
        assertEq(address(fab.book()), address(book));
        assertEq(address(grader.book()), address(book));
        assertEq(fab.payout(), 0x96E854aBDdc5C618ca843956d1303017b586aB75);
        assertEq(fab.owner(), 0x96E854aBDdc5C618ca843956d1303017b586aB75);
        assertEq(book.owner(), 0x96E854aBDdc5C618ca843956d1303017b586aB75);
        assertEq(fab.pendingOwner(), address(0));
        assertEq(book.pendingOwner(), address(0));
    }
}
