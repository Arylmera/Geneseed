---
group: reference
order: 2
title: "Loop actions"
kind: "concept"
section: "CLI & environment"
description: "The geneseed loop actions, one line each."
---
The actions of `geneseed loop`, the state machine behind [Loops](../concepts/loops.md). The `loop` skill calls them for you; [Finish a loop](../guides/loop-finish.md) shows how to drive one by hand.

| action | what it does |
|---|---|
| `check` | lists templates and every brick (available, unavailable, overridden); validates one graph file (`--graph`), with a `kits` key that names each kit a node cannot work without, or one brick file (`--brick`) |
| `init` | writes a fresh `LOOP.md` from a template or graph file, under a title, requirement and trust preset; `--note` or `--note-file <path>` gives the loop the note it starts with (a factory hands its carry here). Each `init` also stamps the worktree's row in the loop registry with the time, which `geneseed factory record` reads ([Factory actions](factory-actions.md)); `--factory <slug>` stores on that row the factory run this loop is a stage of |
| `next` | the only driver of the cycle — returns the next thing to do: run a node, score a card, answer an `awaiting`, or a terminal |
| `score` | scores a declared card (`--declared`) before a mutate node runs, or the real diff (`--diff`, numstat piped on stdin) before a commit |
| `record` | records a brick's reported outcome and advances the graph; `--note` or `--note-file <path>` carries a finding into `LOOP.md`'s notes for the bricks after it: a plan survives the unit, and `review` and `mutation-check` findings last until `apply` reports. From a brick that declares `decides: true` (`review`, `plan`), a note line starting `decision:` is also kept in `LOOP.md`'s `decisions`, which nothing prunes and `next` hands to every brick. `test` cannot report `pass` when that note lists a check as `SKIPPED`: the record is refused and `LOOP.md` does not change |
| `decide` | answers an `awaiting` validation with a verdict and a note; a note line starting `decision:` joins `LOOP.md`'s `decisions`, stamped `decide at <node>` |

Run `geneseed loop --help` for the full flag list.
