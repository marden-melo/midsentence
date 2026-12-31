# Contributing

Thanks for helping. Issues and pull requests are welcome in English or Portuguese.

- Did midsentence accuse an app that had noticed, or miss an answer that was not complete? Open an issue with the smallest code that shows it. That is the most useful report for this project.
- For a small fix, open the pull request directly. For a new option or a change in behavior, open an issue first.

## Set up

You need Node.js 22.19, 24 or newer and [pnpm](https://pnpm.io/installation).

```sh
git clone https://github.com/YOUR-NAME/midsentence
cd midsentence
pnpm install
pnpm run check
```

`pnpm run check` runs the types, the lint and the tests, the same as CI. To run one file: `node --test test/apis.test.ts`.

## Where things are

| File                  | What it does                                                                      |
| --------------------- | --------------------------------------------------------------------------------- |
| `src/preload.cts`     | What `NODE_OPTIONS` loads in each process. Starts the watching                    |
| `src/apis.ts`         | Understands the questions and the answers of each API                             |
| `src/calls.ts`        | Reads the answers on their way to the app, and does what `--cut` and `--drop` ask |
| `src/clients.ts`      | Knows which request the app is answering, and what it answers                     |
| `src/watch.ts`        | Finds out what the app did with each answer, and saves notes                      |
| `src/evidence.ts`     | What the app writes and the command line reads                                    |
| `src/places.ts`       | Finds the line of the app that asked, also in TypeScript                          |
| `src/cli.ts`          | The command line                                                                  |
| `src/run.ts`          | Runs your command and passes signals and the exit code along                      |
| `src/escapes.ts`      | Finds the processes that start without the preload                                |
| `src/node-options.ts` | Adds the preload to `NODE_OPTIONS`                                                |
| `src/notes.ts`        | The temporary folder with what each process wrote                                 |
| `src/supported.ts`    | The versions of Node.js where it works                                            |
| `src/report.ts`       | Puts together what was found                                                      |
| `src/format.ts`       | The text it prints                                                                |

## Rules that keep it trustworthy

- **The app must not notice.** `test/apps/same.mjs` prints all that an app can see of an answer, and it has to be the same with and without midsentence.
- **No accusation without proof.** The report says what happened: the tool that ran, the question that was sent, the status that was answered. When nothing shows it, it says so.
- **Who noticed is left alone.** `test/apps/cases.mjs` has the correct uses, with names that start with `fine`. A false accusation goes there before it is fixed.
- **No words of anybody.** What people and models say is only compared in memory.
- It has no dependencies and should stay so.

## Pull requests

- One change per pull request.
- Fixing a bug? Add a test that fails without your fix.
