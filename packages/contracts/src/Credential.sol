// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {LessonBook} from "./LessonBook.sol";

/// @title ICopyMarks
/// @notice The one question the Credential asks the Grader: is this chip a later copy of a design?
interface ICopyMarks {
    /// @notice The earlier chip a chip shares its design with.
    /// @param circuitId The chip to look up.
    /// @return The earlier chip with the same design, or zero when this chip was the first.
    function sameDesignAs(uint256 circuitId) external view returns (uint256);
}

/// @title Credential
/// @notice One token per learner per lesson passed. It says: this wallet taped out this chip through
///         Sillu and the chip passed this lesson on chain. It does not say who drew the design.
/// @dev Only the Grader issues, its address is fixed here for good, and nothing can revoke or move a
///      token (invariant CR1). Issuing uses a plain mint, so no code of the learner's runs.
///      Follows ERC-5192: every token is locked from the moment it exists.
contract Credential is ERC721 {
    using Strings for uint256;

    /// @notice What a token records.
    /// @param lessonId The lesson passed.
    /// @param circuitId The chip that passed it.
    struct Pass {
        uint256 lessonId;
        uint256 circuitId;
    }

    /// @notice The only address allowed to issue.
    address public immutable grader;
    /// @notice Where lesson names are read from.
    LessonBook public immutable book;

    /// @notice How many credentials exist. Token ids run from 1 to this number.
    uint256 public issued;
    /// @notice A learner's token for a lesson, or zero.
    mapping(address learner => mapping(uint256 lessonId => uint256 tokenId)) public tokenOf;

    mapping(uint256 tokenId => Pass) private _passes;

    /// @notice ERC-5192: emitted once per token, when it is issued.
    /// @param tokenId The token, locked for good.
    event Locked(uint256 tokenId);

    /// @notice Emitted when a credential is issued.
    /// @param tokenId The new token.
    /// @param learner Who holds it.
    /// @param lessonId The lesson passed.
    /// @param circuitId The chip that passed it.
    event CredentialIssued(
        uint256 indexed tokenId, address indexed learner, uint256 indexed lessonId, uint256 circuitId
    );

    error ZeroAddress();
    error OnlyGrader();
    error AlreadyIssued(address learner, uint256 lessonId);
    error NonTransferable();

    /// @notice Fixes the issuer and the LessonBook for good.
    /// @param grader_ The Grader, the only issuer.
    /// @param book_ The LessonBook lesson names are read from.
    constructor(address grader_, LessonBook book_) ERC721("Sillu Credential", "SILLUC") {
        if (grader_ == address(0) || address(book_) == address(0)) revert ZeroAddress();
        grader = grader_;
        book = book_;
    }

    /// @notice Issues a learner's credential for a lesson.
    /// @dev Grader only. Reverts with AlreadyIssued if the learner already holds one for the lesson.
    ///      Emits Transfer, Locked and CredentialIssued.
    /// @param learner Who passed.
    /// @param lessonId The lesson passed.
    /// @param circuitId The chip that passed it.
    /// @return tokenId The new token's id.
    function issue(address learner, uint256 lessonId, uint256 circuitId) external returns (uint256 tokenId) {
        if (msg.sender != grader) revert OnlyGrader();
        if (tokenOf[learner][lessonId] != 0) revert AlreadyIssued(learner, lessonId);
        tokenId = ++issued;
        tokenOf[learner][lessonId] = tokenId;
        _passes[tokenId] = Pass(lessonId, circuitId);
        // A plain mint on purpose: a safe mint would call the learner's code (invariant CR1).
        // forge-lint: disable-next-line(unsafe-oz-erc721-mint)
        _mint(learner, tokenId);
        emit Locked(tokenId);
        emit CredentialIssued(tokenId, learner, lessonId, circuitId);
    }

    /// @notice What a token records.
    /// @dev Reverts if the token does not exist.
    /// @param tokenId The token to read.
    /// @return The lesson passed and the chip that passed it.
    function passOf(uint256 tokenId) external view returns (Pass memory) {
        _requireOwned(tokenId);
        return _passes[tokenId];
    }

    /// @notice ERC-5192: whether a token is locked. Always true.
    /// @dev Reverts if the token does not exist.
    /// @param tokenId The token to check.
    /// @return True.
    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    /// @notice Always reverts: a credential cannot be approved for transfer.
    function approve(address, uint256) public pure override {
        revert NonTransferable();
    }

    /// @notice Always reverts: a credential cannot be approved for transfer.
    function setApprovalForAll(address, bool) public pure override {
        revert NonTransferable();
    }

    // The JSON and SVG below are full of double quotes, so their pieces are written in single quotes.
    // solhint-disable quotes

    /// @notice The token's metadata, built on chain as a data URI.
    /// @dev Holds only numbers and the lesson's name, which the LessonBook restricted to letters,
    ///      digits, spaces and hyphens when the lesson was added (invariant CR2). Reverts if the
    ///      token does not exist.
    /// @param tokenId The token to describe.
    /// @return A base64 JSON data URI.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        Pass memory p = _passes[tokenId];
        string memory lessonName = book.nameOf(p.lessonId);
        string memory lesson = p.lessonId.toString();
        string memory chip = p.circuitId.toString();
        string memory earlier = ICopyMarks(grader).sameDesignAs(p.circuitId).toString();

        string memory json = string.concat(
            '{"name":"Sillu: ',
            lessonName,
            '","description":"',
            _description(lesson, chip, earlier),
            '","attributes":',
            _attributes(lessonName, lesson, chip, earlier),
            ',"image":"data:image/svg+xml;base64,',
            Base64.encode(bytes(_image(lessonName, lesson, chip))),
            '"}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// @notice ERC-165, with ERC-5192 added.
    /// @param interfaceId The interface to check.
    /// @return True for ERC-721, its metadata extension, ERC-165 and ERC-5192.
    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == 0xb45a3c0e || super.supportsInterface(interfaceId);
    }

    /// The one override every transfer, mint and burn passes through: it lets a mint by and refuses
    /// the rest, including any entry point a library update might add.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0)) revert NonTransferable();
    }

    function _description(string memory lesson, string memory chip, string memory earlier)
        private
        pure
        returns (string memory)
    {
        return string.concat(
            "This wallet taped out chip ",
            chip,
            " on the Sillu processor on X Layer, and the chip passed lesson ",
            lesson,
            " on chain. Anyone can run the chip again and check.",
            bytes(earlier).length == 1 && bytes(earlier)[0] == "0"
                ? ""
                : string.concat(" An earlier chip, ", earlier, ", has the same design."),
            " It does not say who drew the design."
        );
    }

    function _attributes(string memory lessonName, string memory lesson, string memory chip, string memory earlier)
        private
        pure
        returns (string memory)
    {
        return string.concat(
            '[{"trait_type":"Lesson","value":"',
            lessonName,
            '"},{"display_type":"number","trait_type":"Lesson number","value":',
            lesson,
            '},{"display_type":"number","trait_type":"Chip","value":',
            chip,
            '},{"display_type":"number","trait_type":"Same design as chip","value":',
            earlier,
            "}]"
        );
    }

    function _image(string memory lessonName, string memory lesson, string memory chip)
        private
        pure
        returns (string memory)
    {
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">',
            '<rect width="400" height="400" fill="#0b0b0b"/>',
            '<rect x="16" y="16" width="368" height="368" fill="none" stroke="#f2f2f2" stroke-width="2"/>',
            '<text x="40" y="76" fill="#f2f2f2" font-family="monospace" font-size="30">Sillu</text>',
            '<text x="40" y="216" fill="#f2f2f2" font-family="monospace" font-size="22">',
            lessonName,
            '</text><text x="40" y="252" fill="#9a9a9a" font-family="monospace" font-size="16">Lesson ',
            lesson,
            '</text><text x="40" y="344" fill="#9a9a9a" font-family="monospace" font-size="16">Chip ',
            chip,
            " on X Layer</text></svg>"
        );
    }
}
