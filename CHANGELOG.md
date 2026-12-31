# Changelog

## 0.1.0

First version.

- Run any Node.js command and see the AI answers that got to the limit, lost their stream, were refused or came empty: `midsentence -- npm run dev`.
- See what the app did with each one: ran a tool with half of the arguments, sent it to another model, answered as if nothing had happened, or noticed.
- Make it happen with `--cut 30`, which lowers the limit of the real model, and `--drop 5`, which ends the streams.
