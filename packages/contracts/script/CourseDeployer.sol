// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {CommonBase} from "forge-std/Base.sol";
import {ICircuits} from "../src/interfaces/ITapeOut.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Credential} from "../src/Credential.sol";
import {Grader} from "../src/Grader.sol";
import {Fab} from "../src/Fab.sol";

/// @title CourseDeployer
/// @notice Deploys the LessonBook, Credential, Grader and Fab so that they name each other for good.
/// @dev The Credential must know the Grader and the Grader must know the Fab before either exists,
///      so their addresses are worked out from the deployer's next nonces. Nothing rests on that
///      arithmetic being right: the Grader's constructor checks that the Credential names it, and
///      the Fab's checks that the Grader names it, so a wrong guess reverts the deploy.
abstract contract CourseDeployer is CommonBase {
    struct Deployed {
        LessonBook book;
        Credential credential;
        Grader grader;
        Fab fab;
    }

    /// @param deployer The account the four contracts are created from, in this order and with no
    ///        other transaction in between: LessonBook, Credential, Grader, Fab.
    /// @param circuits The Sillu processor's circuits contract.
    /// @param payout The one address the Fab's income and float can be withdrawn to.
    /// @param operator The address that administers the LessonBook and the Fab.
    /// @param freeTriesPerLesson Free chips one learner may make for one free lesson.
    function _deployCourse(
        address deployer,
        ICircuits circuits,
        address payout,
        address operator,
        uint256 freeTriesPerLesson
    ) internal returns (Deployed memory d) {
        uint256 nonce = vm.getNonce(deployer);
        address graderAt = vm.computeCreateAddress(deployer, nonce + 2);
        address fabAt = vm.computeCreateAddress(deployer, nonce + 3);
        d.book = new LessonBook(operator);
        d.credential = new Credential(graderAt, d.book);
        d.grader = new Grader(circuits, d.book, d.credential, fabAt);
        d.fab = new Fab(circuits, d.book, d.grader, payout, operator, freeTriesPerLesson);
    }
}
