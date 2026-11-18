// Not covered here: what the new lessons do for learners and what a run costs (test/CourseRevisionRehearsal.fork.t.sol), whether a replay chip can pass them (test/audit/ReplayChip.audit.t.sol), and a LessonBook or Fab other than the live ones. The read-back checks can only fail if those contracts answered wrongly, so here they are reached by making the live contracts answer wrongly with vm.mockCall.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AttackFixture} from "./attack/AttackFixture.t.sol";
import {CourseRevision} from "../src/CourseRevision.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Fab} from "../src/Fab.sol";
import {Course} from "../script/course/Course.sol";

/// CourseRevision against the live LessonBook and Fab on a fork of X Layer, with the operator wallet
/// impersonated. Every test starts from today's chain with the revision deployed and no offer made,
/// and the suite skips itself once the revision is live on chain.
contract CourseRevisionForkTest is AttackFixture {
    CourseRevision internal revision;
    CourseRevision.Replacement[5] internal replacements;
    uint256 internal countBefore;

    function setUp() public {
        _enterFork();
        // Once the revision is live, lesson 12 is retired and there is nothing left to refuse on chain.
        if (book.lesson(Course.MEMORY_BIT).retired) vm.skip(true);
        revision = _newRevision();
        CourseRevision.Replacement[5] memory r = Course.revisionReplacements();
        for (uint256 i = 0; i < 5; ++i) {
            replacements[i] = r[i];
        }
        countBefore = book.lessonCount();
    }

    function _replacements() internal view returns (CourseRevision.Replacement[5] memory) {
        return replacements;
    }

    function _revise(CourseRevision.Replacement[5] memory r) internal {
        vm.prank(stranger);
        revision.revise(r);
    }

    /// Nothing a refused run could have touched has moved.
    function _assertUntouched() internal view {
        assertFalse(revision.revised(), "marked as run");
        assertEq(book.lessonCount(), countBefore, "a lesson was added");
        assertFalse(book.lesson(Course.MEMORY_BIT).retired, "lesson 12 was retired");
        assertEq(book.owner(), operator, "LessonBook owner");
        assertEq(fab.owner(), operator, "Fab owner");
        assertEq(fab.maxBemPerChip(), 2_000_128, "BEM ceiling");
    }

    function test_Constructor_FixesWhatTheRunWillDo() public view {
        assertEq(address(revision.book()), address(book), "book");
        assertEq(address(revision.fab()), address(fab), "fab");
        assertEq(revision.operator(), PAYOUT, "control returns to the operator wallet");
        assertEq(revision.maxBemPerChip(), 2_100_000, "ceiling");
        assertFalse(revision.revised(), "not run");
        bytes32[5] memory c = revision.commitments();
        uint256[5] memory p = revision.prices();
        CourseRevision.Replacement[5] memory r = _replacements();
        for (uint256 i = 0; i < 5; ++i) {
            assertEq(c[i], keccak256(abi.encode(r[i].name, r[i].spec, r[i].tests)), "commitment is over the data");
            assertEq(p[i], fab.priceOf(Course.MEMORY_BIT + i), "price is the live lesson's");
            assertEq(p[i], 0.004 ether, "0.004 OKB");
        }
        assertEq(address(revision).balance, 0, "holds no money");
    }

    function test_Constructor_RefusesBadSettings() public {
        bytes32[5] memory c = Course.revisionCommitments();
        uint256[5] memory p = Course.revisionPrices();

        vm.expectRevert(CourseRevision.ZeroAddress.selector);
        new CourseRevision(LessonBook(address(0)), fab, operator, c, p, 1);
        vm.expectRevert(CourseRevision.ZeroAddress.selector);
        new CourseRevision(book, Fab(payable(address(0))), operator, c, p, 1);
        vm.expectRevert(CourseRevision.ZeroAddress.selector);
        new CourseRevision(book, fab, address(0), c, p, 1);

        LessonBook other = new LessonBook(operator);
        vm.expectRevert(CourseRevision.WiringMismatch.selector);
        new CourseRevision(other, fab, operator, c, p, 1);

        vm.expectRevert(abi.encodeWithSelector(CourseRevision.OperatorIsNotOwner.selector, operator, operator));
        new CourseRevision(book, fab, stranger, c, p, 1);

        bytes32 kept = c[3];
        c[3] = bytes32(0);
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.EmptyCommitment.selector, 3));
        new CourseRevision(book, fab, operator, c, p, 1);
        c[3] = kept;

        p[1] = 0;
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.ZeroPrice.selector, 1));
        new CourseRevision(book, fab, operator, c, p, 1);
        p[1] = 0.004 ether;

        vm.expectRevert(CourseRevision.ZeroBemCeiling.selector);
        new CourseRevision(book, fab, operator, c, p, 0);
    }

    function test_Revise_RefusedBeforeBothOffers() public {
        CourseRevision.Replacement[5] memory r = _replacements();
        address here = address(revision);

        vm.expectRevert(abi.encodeWithSelector(CourseRevision.NotOffered.selector, address(0), address(0)));
        _revise(r);

        vm.prank(operator);
        book.transferOwnership(here);
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.NotOffered.selector, here, address(0)));
        _revise(r);

        // The operator withdraws the LessonBook offer by making another, and offers only the Fab.
        vm.startPrank(operator);
        book.transferOwnership(address(0));
        fab.transferOwnership(here);
        vm.stopPrank();
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.NotOffered.selector, address(0), here));
        _revise(r);

        // Offered to someone else, not to the revision.
        _offer(stranger);
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.NotOffered.selector, stranger, stranger));
        _revise(r);
        _assertUntouched();

        _offer(here);
        _revise(r);
        assertTrue(revision.revised(), "runs once both are offered");
    }

    function testFuzz_Revise_RefusesTestsOneByteOff(uint256 index, uint256 position, uint8 flip) public {
        index = bound(index, 0, 4);
        flip = uint8(bound(flip, 1, 255));
        CourseRevision.Replacement[5] memory r = _replacements();
        position = bound(position, 0, r[index].tests.length - 1);
        r[index].tests[position] ^= bytes1(flip);

        _offer(address(revision));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.CommitmentMismatch.selector, index));
        _revise(r);
    }

    function testFuzz_Revise_RefusesNameOneByteOff(uint256 index, uint256 position, uint8 flip) public {
        index = bound(index, 0, 4);
        flip = uint8(bound(flip, 1, 255));
        CourseRevision.Replacement[5] memory r = _replacements();
        bytes memory name = bytes(r[index].name);
        name[bound(position, 0, name.length - 1)] ^= bytes1(flip);
        r[index].name = string(name);

        _offer(address(revision));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.CommitmentMismatch.selector, index));
        _revise(r);
    }

    /// One byte of the spec's encoding changed: a byte of one of its twelve uint32 fields, or one of
    /// its two flags turned over, which is the only other value a flag can hold.
    function testFuzz_Revise_RefusesSpecOneByteOff(uint256 index, uint256 field, uint256 place, uint8 flip) public {
        index = bound(index, 0, 4);
        field = bound(field, 0, 13);
        flip = uint8(bound(flip, 1, 255));
        CourseRevision.Replacement[5] memory r = _replacements();
        bytes memory encoded = abi.encode(r[index].spec);
        if (field == 2 || field == 13) {
            encoded[32 * field + 31] ^= bytes1(0x01);
        } else {
            encoded[32 * field + 28 + bound(place, 0, 3)] ^= bytes1(flip);
        }
        r[index].spec = abi.decode(encoded, (LessonBook.Lesson));

        _offer(address(revision));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.CommitmentMismatch.selector, index));
        _revise(r);
    }

    function test_Revise_RefusesTheRightLessonsInAnotherOrder() public {
        CourseRevision.Replacement[5] memory r = _replacements();
        (r[1], r[2]) = (r[2], r[1]);
        _offer(address(revision));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.CommitmentMismatch.selector, 1));
        _revise(r);
        _assertOffersStand();
    }

    function test_Revise_RefusesASecondRun() public {
        CourseRevision.Replacement[5] memory r = _replacements();
        _offer(address(revision));
        _revise(r);

        vm.expectRevert(CourseRevision.AlreadyRevised.selector);
        _revise(r);

        // Even offered both contracts again, it never runs a second time.
        _acceptBack();
        _offer(address(revision));
        vm.expectRevert(CourseRevision.AlreadyRevised.selector);
        _revise(r);
        assertEq(book.lessonCount(), countBefore + 5, "five lessons added, once");
    }

    function test_Revise_RefusedWhenTheOperatorNoLongerOwnsBoth() public {
        vm.prank(operator);
        fab.transferOwnership(stranger);
        vm.startPrank(stranger);
        fab.acceptOwnership();
        fab.transferOwnership(address(revision));
        vm.stopPrank();
        vm.prank(operator);
        book.transferOwnership(address(revision));

        vm.expectRevert(abi.encodeWithSelector(CourseRevision.OperatorIsNotOwner.selector, operator, stranger));
        _revise(_replacements());
        assertEq(book.lessonCount(), countBefore, "nothing added");
    }

    function test_AfterARun_OnlyTheOperatorCanTakeControl() public {
        _offer(address(revision));
        _revise(_replacements());

        assertEq(book.owner(), address(revision), "LessonBook held by the revision until accepted");
        assertEq(fab.owner(), address(revision), "Fab held by the revision until accepted");
        assertEq(book.pendingOwner(), operator, "LessonBook offered to the operator");
        assertEq(fab.pendingOwner(), operator, "Fab offered to the operator");

        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        book.acceptOwnership();
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        fab.acceptOwnership();
        vm.stopPrank();

        _acceptBack();
        assertEq(book.owner(), operator, "LessonBook back with the operator");
        assertEq(fab.owner(), operator, "Fab back with the operator");
        assertEq(book.pendingOwner(), address(0), "nothing pending on the LessonBook");
        assertEq(fab.pendingOwner(), address(0), "nothing pending on the Fab");
    }

    /// After a run, no call to the revision by anyone, through any of its functions or none, moves
    /// either contract's owner or its offer. Each run of this test makes the revision once.
    /// forge-config: default.fuzz.runs = 64
    function testFuzz_AfterARun_NoCallToTheRevisionMovesControl(uint256 pick, bytes calldata tail, address caller)
        public
    {
        _offer(address(revision));
        _revise(_replacements());

        bytes4[11] memory selectors = [
            revision.revise.selector,
            revision.commitments.selector,
            revision.prices.selector,
            revision.book.selector,
            revision.fab.selector,
            revision.operator.selector,
            revision.maxBemPerChip.selector,
            revision.revised.selector,
            revision.FIRST_REPLACED.selector,
            revision.REPLACED.selector,
            Ownable.transferOwnership.selector
        ];
        vm.assume(caller != address(revision));
        pick = bound(pick, 0, selectors.length);
        bytes memory data = pick == selectors.length ? tail : abi.encodePacked(selectors[pick], tail);
        vm.deal(caller, 1 ether);
        vm.prank(caller);
        (bool ok,) = address(revision).call{value: pick % 2 == 0 ? 0 : 1}(data);
        // The run and a transfer of ownership, which the revision does not have, always fail. Only a
        // read can succeed.
        if (pick == 0 || pick == 10) assertFalse(ok, "a write went through");

        assertEq(book.owner(), address(revision), "LessonBook owner moved");
        assertEq(fab.owner(), address(revision), "Fab owner moved");
        assertEq(book.pendingOwner(), operator, "LessonBook offer moved");
        assertEq(fab.pendingOwner(), operator, "Fab offer moved");
        assertEq(book.lessonCount(), countBefore + 5, "lessons moved");
        assertEq(address(revision).balance, 0, "took money");
    }

    function test_HoldsNoMoney() public {
        vm.deal(stranger, 1 ether);
        vm.startPrank(stranger);
        (bool ok,) = address(revision).call{value: 1}("");
        assertFalse(ok, "took plain OKB");
        (ok,) = address(revision).call{value: 1}(abi.encodeCall(CourseRevision.revise, (_replacements())));
        assertFalse(ok, "took OKB with a run");
        vm.stopPrank();
        assertEq(address(revision).balance, 0, "balance");
    }

    function test_Revise_UndoneWhenALessonReadsBackOtherThanCommitted() public {
        CourseRevision.Replacement[5] memory r = _replacements();
        _offer(address(revision));
        uint256 first = countBefore + 1;

        vm.mockCall(address(book), abi.encodeCall(LessonBook.rowsOf, (first + 3)), abi.encode(hex"00"));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.LessonMismatch.selector, first + 3));
        _revise(r);
        vm.clearMockedCalls();

        vm.mockCall(address(fab), abi.encodeCall(fab.priceOf, (first + 2)), abi.encode(uint256(1)));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.LessonMismatch.selector, first + 2));
        _revise(r);
        vm.clearMockedCalls();

        uint256[] memory wrong = new uint256[](1);
        wrong[0] = 11;
        vm.mockCall(address(book), abi.encodeCall(LessonBook.requiredLessons, (first + 1)), abi.encode(wrong));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.LessonMismatch.selector, first + 1));
        _revise(r);
        vm.clearMockedCalls();

        LessonBook.Lesson memory stillLive = book.lesson(Course.ALU);
        vm.mockCall(address(book), abi.encodeCall(LessonBook.lesson, (Course.ALU)), abi.encode(stillLive));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.LessonMismatch.selector, first + 3));
        _revise(r);
        vm.clearMockedCalls();

        _assertOffersStand();
    }

    function test_Revise_UndoneWhenTheCeilingReadsBackWrong() public {
        _offer(address(revision));
        vm.mockCall(address(fab), abi.encodeCall(fab.maxBemPerChip, ()), abi.encode(uint256(2_000_128)));
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.CeilingMismatch.selector, 2_000_128));
        _revise(_replacements());
        vm.clearMockedCalls();
        _assertOffersStand();
    }

    function test_Revise_UndoneWhenControlIsNotOfferedBackToTheOperator() public {
        _offer(address(revision));
        vm.mockCall(address(book), abi.encodeCall(Ownable.transferOwnership, (operator)), "");
        vm.expectRevert(abi.encodeWithSelector(CourseRevision.ControlNotOffered.selector, address(0), operator));
        _revise(_replacements());
        vm.clearMockedCalls();
        _assertOffersStand();
    }

    function test_Revise_EmitsTheRun() public {
        _offer(address(revision));
        bytes32[5] memory c = Course.revisionCommitments();
        for (uint256 i = 0; i < 5; ++i) {
            vm.expectEmit(true, true, false, true, address(revision));
            emit CourseRevision.LessonReplaced(12 + i, countBefore + 1 + i, c[i], 0.004 ether);
        }
        vm.expectEmit(true, true, false, true, address(revision));
        emit CourseRevision.CourseRevised(stranger, countBefore + 1, 2_100_000, operator);
        _revise(_replacements());
    }

    /// A refused run leaves both offers standing and nothing else changed.
    function _assertOffersStand() internal view {
        assertFalse(revision.revised(), "marked as run");
        assertEq(book.lessonCount(), countBefore, "a lesson was added");
        assertEq(book.pendingOwner(), address(revision), "LessonBook offer");
        assertEq(fab.pendingOwner(), address(revision), "Fab offer");
        assertEq(book.owner(), operator, "LessonBook owner");
        assertEq(fab.owner(), operator, "Fab owner");
        assertEq(fab.maxBemPerChip(), 2_000_128, "BEM ceiling");
    }
}
