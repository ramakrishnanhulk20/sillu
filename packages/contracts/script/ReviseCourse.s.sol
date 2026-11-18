// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Course} from "./course/Course.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Fab} from "../src/Fab.sol";
import {CourseRevision} from "../src/CourseRevision.sol";

/// @title ReviseCourse
/// @notice The course revision of 18 Nov 2026, in two moves, each its own run of this script.
///         Move 1, run(): deploys the CourseRevision and prints the two offers the operator wallet
///         signs. Move 2, revise(address): once both offers are made, sends it the five lessons and
///         prints the two accepts that give the operator wallet control back.
/// @dev Reads PRIVATE_KEY, the sender of both moves (any funded key: it gains no power over the
///      course), PAYOUT_ADDRESS, the operator wallet, which must own the LessonBook and the Fab, and
///      deployments/course-<chain id>.json. On X Layer mainnet each move runs only with
///      SILLU_MAINNET=true. Nothing here signs for the operator wallet.
contract ReviseCourse is Script {
    uint256 internal constant XLAYER_MAINNET = 196;

    /// @notice Move 1: deploys the CourseRevision for the course in the deployment record.
    /// @dev Reverts on chain 196 unless SILLU_MAINNET=true, unless PAYOUT_ADDRESS owns both contracts,
    ///      and once lesson 12 is retired.
    function run() external {
        _guard();
        (LessonBook book, Fab fab) = _course();
        address operator = vm.envAddress("PAYOUT_ADDRESS");
        require(book.owner() == operator && fab.owner() == operator, "PAYOUT_ADDRESS does not own both contracts");
        require(!book.lesson(Course.REVISED_FIRST).retired, "lesson 12 is retired: the revision has already run");
        bytes32[5] memory commitments = Course.revisionCommitments();
        uint256[5] memory prices = Course.revisionPrices();

        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        CourseRevision revision =
            new CourseRevision(book, fab, operator, commitments, prices, Course.REVISION_MAX_BEM_PER_CHIP);
        vm.stopBroadcast();

        console.log("CourseRevision deployed at", address(revision));
        for (uint256 i = 0; i < Course.REVISED_LESSONS; ++i) {
            console.log(string.concat("  commitment, ", Course.name(Course.REVISED_FIRST + i), ":"));
            console.logBytes32(commitments[i]);
        }
        console.log("  price of each new lesson (wei)", Course.REVISION_PRICE);
        console.log("  BEM ceiling per chip after the run", Course.REVISION_MAX_BEM_PER_CHIP);
        console.log("");
        console.log("Next: the operator wallet signs these two offers, then move 2 runs.");
        bytes memory offer = abi.encodeCall(Ownable.transferOwnership, (address(revision)));
        _printCall("Offer 1 of 2", operator, address(book), "LessonBook", offer);
        _printCall("Offer 2 of 2", operator, address(fab), "Fab", offer);
    }

    /// @notice Move 2: sends the five lessons to a deployed CourseRevision.
    /// @dev Reverts on chain 196 unless SILLU_MAINNET=true, for a revision of another course or one
    ///      that has run, until both offers are made, and when Course.sol no longer matches the
    ///      revision's commitments.
    /// @param revision The CourseRevision move 1 deployed.
    function revise(CourseRevision revision) external {
        _guard();
        (LessonBook book, Fab fab) = _course();
        require(address(revision.book()) == address(book) && address(revision.fab()) == address(fab), "not this course");
        require(!revision.revised(), "the revision has already run");
        require(book.pendingOwner() == address(revision), "the LessonBook is not offered to the revision");
        require(fab.pendingOwner() == address(revision), "the Fab is not offered to the revision");
        CourseRevision.Replacement[5] memory replacements = Course.revisionReplacements();
        bytes32[5] memory committed = revision.commitments();
        for (uint256 i = 0; i < Course.REVISED_LESSONS; ++i) {
            CourseRevision.Replacement memory r = replacements[i];
            require(keccak256(abi.encode(r.name, r.spec, r.tests)) == committed[i], "Course.sol differs from a commitment");
        }
        uint256 first = book.lessonCount() + 1;

        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        revision.revise(replacements);
        vm.stopBroadcast();

        console.log("Revision run. New lessons, in course order:");
        for (uint256 i = 0; i < Course.REVISED_LESSONS; ++i) {
            console.log(string.concat("  lesson ", vm.toString(first + i), ": ", book.nameOf(first + i)));
        }
        console.log("LessonBook pending owner", book.pendingOwner());
        console.log("Fab pending owner       ", fab.pendingOwner());
        console.log("");
        console.log("Next: the operator wallet signs these two accepts.");
        bytes memory accept = abi.encodeCall(Ownable2Step.acceptOwnership, ());
        _printCall("Accept 1 of 2", revision.operator(), address(book), "LessonBook", accept);
        _printCall("Accept 2 of 2", revision.operator(), address(fab), "Fab", accept);
    }

    function _guard() internal view {
        if (block.chainid == XLAYER_MAINNET) {
            require(vm.envOr("SILLU_MAINNET", false), "X Layer mainnet needs SILLU_MAINNET=true");
        }
    }

    function _course() internal view returns (LessonBook book, Fab fab) {
        string memory json = vm.readFile(
            string.concat(vm.projectRoot(), "/deployments/course-", vm.toString(block.chainid), ".json")
        );
        book = LessonBook(vm.parseJsonAddress(json, ".book"));
        fab = Fab(vm.parseJsonAddress(json, ".fab"));
    }

    function _printCall(string memory title, address from, address to, string memory label, bytes memory data)
        internal
        pure
    {
        console.log(string.concat(title, ". From: ", vm.toString(from)));
        console.log(string.concat("  To: ", vm.toString(to), " (", label, ")"));
        console.log("  Value: 0");
        console.log(string.concat("  Data: ", vm.toString(data)));
    }
}
