# Security

NouSR is a command-line simulator you run on your own computer. It has no server, no accounts and no login.

## Reporting a problem
Use **Report a vulnerability** on this repository's Security tab. Please don't open a public issue for a security problem.
I aim to answer within 14 days. There are no releases yet, so fixes go to `main`.

## What it touches
| | |
|---|---|
| **Reads** | the scenario, team and account scan files you give it |
| **Writes** | the result files you ask for |
| **Runs** | `git`, only to note which version made a result |
| **Uses the internet** | The simulator doesn't. Setup does: it downloads packages from npm and Fribbels' optimizer from GitHub. The separate game data tools use the GitHub CLI |

## Good to know
- **Files from other people:** a scenario or scan is treated as data. If one can crash NouSR, write somewhere you didn't choose,
  or run something, that's a security problem. Please report it.
- **Wrong numbers** are ordinary bugs. Please open an issue.
- **Code from others:** NouSR uses [Fribbels' optimizer](https://github.com/fribbels/hsr-optimizer) and npm packages. Report
  problems in those to their own projects.
- This is a one-person hobby project. No security professional has reviewed it.
