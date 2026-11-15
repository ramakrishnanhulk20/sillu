// Not covered here: how a wallet or an explorer draws the metadata (only that it is well-formed JSON holding the right values), and the Grader's decision to issue, which test/Grader.fork.t.sol covers. The Grader here is a stand-in that issues on command.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Credential} from "../src/Credential.sol";

contract StandInGrader {
    Credential public credential;
    mapping(uint256 => uint256) public sameDesignAs;

    function bind(Credential credential_) external {
        credential = credential_;
    }

    function setSameDesignAs(uint256 circuitId, uint256 earlier) external {
        sameDesignAs[circuitId] = earlier;
    }

    function issue(address learner, uint256 lessonId, uint256 circuitId) external returns (uint256) {
        return credential.issue(learner, lessonId, circuitId);
    }
}

/// A holder whose every function reverts, to show that issuing calls nothing on the learner.
contract RefusesEverything {
    fallback() external {
        revert("called");
    }
}

contract CredentialTest is Test {
    LessonBook internal book;
    StandInGrader internal grader;
    Credential internal credential;
    address internal learner = makeAddr("learner");
    address internal other = makeAddr("other");

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Locked(uint256 tokenId);
    event CredentialIssued(uint256 indexed tokenId, address indexed learner, uint256 indexed lessonId, uint256 circuitId);

    function setUp() public {
        book = new LessonBook(address(this));
        LessonBook.Lesson memory l = LessonBook.Lesson({
            nIn: 1,
            nOut: 1,
            stateful: false,
            runs: 2,
            tests: 0,
            fixedTests: 0,
            beats: 1,
            maxParts: 8,
            maxGates: 8,
            maxStateBits: 0,
            maxReuses: 0,
            maxNetlistBytes: 56,
            gasPerBeat: 132_000,
            retired: false
        });
        book.addLesson("NOT gate", l, hex"00010100", new uint256[](0));
        book.addLesson("Sillu-4 computer", l, hex"00010100", new uint256[](0));
        grader = new StandInGrader();
        credential = new Credential(address(grader), book);
        grader.bind(credential);
    }

    /// Deploys a Credential from an outside call. With forge's dynamic test linking a `new` inside a
    /// test is a cheatcode, and an expected revert on a cheatcode ends the whole test as if it had passed.
    function newCredential(address grader_, LessonBook book_) external returns (Credential) {
        return new Credential(grader_, book_);
    }

    function test_Constructor_RefusesZeroAddresses() public {
        vm.expectRevert(Credential.ZeroAddress.selector);
        this.newCredential(address(0), book);
        vm.expectRevert(Credential.ZeroAddress.selector);
        this.newCredential(address(grader), LessonBook(address(0)));
        assertEq(this.newCredential(address(grader), book).grader(), address(grader), "both given: deployed");
    }

    function test_Issue_MintsOneLockedTokenAndRecordsThePass() public {
        vm.expectEmit(address(credential));
        emit Transfer(address(0), learner, 1);
        vm.expectEmit(address(credential));
        emit Locked(1);
        vm.expectEmit(address(credential));
        emit CredentialIssued(1, learner, 1, 77);
        uint256 tokenId = grader.issue(learner, 1, 77);

        assertEq(tokenId, 1, "token ids start at 1");
        assertEq(credential.ownerOf(1), learner, "held by the learner");
        assertEq(credential.tokenOf(learner, 1), 1, "found by learner and lesson");
        assertEq(credential.issued(), 1, "count");
        assertTrue(credential.locked(1), "locked");
        Credential.Pass memory p = credential.passOf(1);
        assertEq(p.lessonId, 1, "lesson");
        assertEq(p.circuitId, 77, "chip");
    }

    /// Invariant CR1: only the Grader issues.
    function testFuzz_Issue_OnlyTheGrader(address caller) public {
        vm.assume(caller != address(grader));
        vm.prank(caller);
        vm.expectRevert(Credential.OnlyGrader.selector);
        credential.issue(learner, 1, 77);
    }

    /// Invariant CR1: at most one credential per learner per lesson.
    function test_Issue_OncePerLearnerPerLesson() public {
        grader.issue(learner, 1, 77);
        vm.expectRevert(abi.encodeWithSelector(Credential.AlreadyIssued.selector, learner, 1));
        grader.issue(learner, 1, 78);

        grader.issue(learner, 2, 79);
        grader.issue(other, 1, 80);
        assertEq(credential.balanceOf(learner), 2, "one per lesson");
        assertEq(credential.balanceOf(other), 1, "one per learner");
    }

    /// Invariant CR1: issuing runs no code of the learner's.
    function test_Issue_CallsNothingOnTheHolder() public {
        address holder = address(new RefusesEverything());
        grader.issue(holder, 1, 77);
        assertEq(credential.ownerOf(1), holder, "issued to a contract that refuses every call");
    }

    /// Invariant CR1: no path moves a credential, for its holder or anyone else.
    function test_Token_CannotBeMovedApprovedOrBurned() public {
        grader.issue(learner, 1, 77);

        vm.startPrank(learner);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.transferFrom(learner, other, 1);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.safeTransferFrom(learner, other, 1);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.safeTransferFrom(learner, other, 1, "data");
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.approve(other, 1);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.setApprovalForAll(other, true);
        vm.stopPrank();

        vm.prank(address(grader));
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, address(grader), 1));
        credential.transferFrom(learner, other, 1);

        assertEq(credential.ownerOf(1), learner, "still with the learner");
        assertEq(credential.getApproved(1), address(0), "no approval exists");
    }

    function test_Reads_RevertForATokenThatDoesNotExist() public {
        bytes memory reason = abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1);
        vm.expectRevert(reason);
        credential.tokenURI(1);
        vm.expectRevert(reason);
        credential.locked(1);
        vm.expectRevert(reason);
        credential.passOf(1);
    }

    function test_SupportsInterface_Erc721MetadataErc165AndErc5192() public view {
        assertTrue(credential.supportsInterface(type(IERC721).interfaceId), "ERC-721");
        assertTrue(credential.supportsInterface(0x5b5e139f), "ERC-721 metadata");
        assertTrue(credential.supportsInterface(0x01ffc9a7), "ERC-165");
        assertTrue(credential.supportsInterface(0xb45a3c0e), "ERC-5192");
        assertFalse(credential.supportsInterface(0xffffffff), "not everything");
    }

    function test_TokenURI_IsWellFormedJsonHoldingThePass() public {
        grader.issue(learner, 2, 4242);
        string memory json = _json(1);

        assertEq(vm.parseJsonString(json, ".name"), "Sillu: Sillu-4 computer", "name");
        assertEq(vm.parseJsonString(json, ".attributes[0].value"), "Sillu-4 computer", "lesson name");
        assertEq(vm.parseJsonUint(json, ".attributes[1].value"), 2, "lesson number");
        assertEq(vm.parseJsonUint(json, ".attributes[2].value"), 4242, "chip");
        assertEq(vm.parseJsonUint(json, ".attributes[3].value"), 0, "first of its design");

        string memory description = vm.parseJsonString(json, ".description");
        assertTrue(vm.contains(description, "chip 4242"), "description names the chip");
        assertTrue(vm.contains(description, "does not say who drew the design"), "description states the limit");
        assertFalse(vm.contains(description, "earlier chip"), "no copy marker on a first design");

        string memory image = vm.parseJsonString(json, ".image");
        string memory svg = string(Base64.decode(_after(image, "data:image/svg+xml;base64,")));
        assertTrue(vm.contains(svg, "Sillu-4 computer"), "image carries the lesson name");
        assertTrue(vm.contains(svg, "Chip 4242"), "image carries the chip");
    }

    /// The metadata must show a copy for what it is.
    function test_TokenURI_NamesTheEarlierChipOfTheSameDesign() public {
        grader.issue(learner, 1, 90);
        grader.setSameDesignAs(90, 12);
        string memory json = _json(1);
        assertEq(vm.parseJsonUint(json, ".attributes[3].value"), 12, "same design as chip 12");
        assertTrue(
            vm.contains(vm.parseJsonString(json, ".description"), "An earlier chip, 12, has the same design."),
            "description shows the copy"
        );
    }

    /// Invariant CR2: the metadata parses for any chip id a token can carry.
    function testFuzz_TokenURI_ParsesForAnyChipId(uint256 circuitId, uint256 earlier) public {
        grader.issue(learner, 1, circuitId);
        grader.setSameDesignAs(circuitId, earlier);
        string memory json = _json(1);
        assertEq(vm.parseJsonString(json, ".name"), "Sillu: NOT gate", "name");
        assertEq(vm.parseJsonUint(json, ".attributes[2].value"), circuitId, "chip");
        assertEq(vm.parseJsonUint(json, ".attributes[3].value"), earlier, "earlier chip");
    }

    function _json(uint256 tokenId) internal view returns (string memory) {
        return string(Base64.decode(_after(credential.tokenURI(tokenId), "data:application/json;base64,")));
    }

    function _after(string memory s, string memory prefix) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        bytes memory p = bytes(prefix);
        require(b.length >= p.length, "prefix longer than string");
        for (uint256 i = 0; i < p.length; ++i) {
            require(b[i] == p[i], "wrong prefix");
        }
        bytes memory rest = new bytes(b.length - p.length);
        for (uint256 i = 0; i < rest.length; ++i) {
            rest[i] = b[p.length + i];
        }
        return string(rest);
    }
}
