// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Fab} from "../src/Fab.sol";

/// @title HandOverCourse
/// @notice Offers control of the LessonBook and the Fab to PAYOUT_ADDRESS. Control moves only when
///         that wallet calls acceptOwnership on each, so a wrong address takes nothing.
/// @dev Run after SeedCourse has passed all 16 lessons: the seed needs the deployer to set prices.
///      Reads PRIVATE_KEY, PAYOUT_ADDRESS and deployments/course-<chain id>.json. On X Layer mainnet
///      it runs only with SILLU_MAINNET=true.
contract HandOverCourse is Script {
    uint256 internal constant XLAYER_MAINNET = 196;

    /// @notice Starts the two-step transfer of both contracts and prints the pending owners.
    /// @dev Reverts on chain 196 unless SILLU_MAINNET=true, and when the key is not the current owner.
    function run() external {
        if (block.chainid == XLAYER_MAINNET) {
            require(vm.envOr("SILLU_MAINNET", false), "X Layer mainnet needs SILLU_MAINNET=true");
        }
        uint256 key = vm.envUint("PRIVATE_KEY");
        address payout = vm.envAddress("PAYOUT_ADDRESS");
        string memory json = vm.readFile(
            string.concat(vm.projectRoot(), "/deployments/course-", vm.toString(block.chainid), ".json")
        );
        LessonBook book = LessonBook(vm.parseJsonAddress(json, ".book"));
        Fab fab = Fab(vm.parseJsonAddress(json, ".fab"));

        vm.startBroadcast(key);
        book.transferOwnership(payout);
        fab.transferOwnership(payout);
        vm.stopBroadcast();

        console.log("LessonBook pending owner", book.pendingOwner());
        console.log("Fab pending owner       ", fab.pendingOwner());
    }
}
