// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20Balance {
    function balanceOf(address who) external view returns (uint256);
}

/// @title ProvenBallot
/// @notice Holder polls for the Proven arena, for example "which model joins next".
/// Only the arena wallet that deployed this contract can open a poll. Anyone holding PROVEN can vote
/// while a poll is open, and can change their vote until it closes; only the last vote counts.
/// The contract does not count votes. Each voter is weighted off-chain by their PROVEN balance at one
/// single moment, the tally, so moving tokens to another wallet cannot count the same tokens twice.
/// No funds are ever held, no tokens move, nothing can be withdrawn.
contract ProvenBallot {
    IERC20Balance public immutable token;
    address public immutable arena;

    struct Poll {
        uint64 opensAt;
        uint64 closesAt;
        uint8 options;
    }

    Poll[] public polls;

    event PollOpened(uint256 indexed pollId, string question, string[] options, uint64 opensAt, uint64 closesAt);
    event Voted(uint256 indexed pollId, address indexed voter, uint8 option);

    error NotArena();
    error BadPoll();
    error Closed();
    error BadOption();
    error NoTokens();

    constructor(IERC20Balance token_) {
        token = token_;
        arena = msg.sender;
    }

    /// @notice Open a poll that runs from now until `closesAt` (unix seconds).
    function open(string calldata question, string[] calldata options, uint64 closesAt) external returns (uint256 pollId) {
        if (msg.sender != arena) revert NotArena();
        if (options.length < 2 || options.length > 8 || closesAt <= block.timestamp || closesAt > block.timestamp + 30 days) revert BadPoll();
        pollId = polls.length;
        polls.push(Poll(uint64(block.timestamp), closesAt, uint8(options.length)));
        emit PollOpened(pollId, question, options, uint64(block.timestamp), closesAt);
    }

    /// @notice Vote for `option` (0-based) in poll `pollId`. Calling again replaces your earlier vote.
    function vote(uint256 pollId, uint8 option) external {
        if (pollId >= polls.length) revert BadPoll();
        Poll memory p = polls[pollId];
        if (block.timestamp >= p.closesAt) revert Closed();
        if (option >= p.options) revert BadOption();
        if (token.balanceOf(msg.sender) == 0) revert NoTokens();
        emit Voted(pollId, msg.sender, option);
    }

    function pollCount() external view returns (uint256) {
        return polls.length;
    }
}
