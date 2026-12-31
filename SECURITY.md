# Security

Please report vulnerabilities in private, through [Report a vulnerability](https://github.com/marden-melo/midsentence/security/advisories/new), and not in a public issue.

Fixes go into the latest version.

midsentence is a development tool that runs inside your app. It reads the questions to AI models and their answers in memory, to know how they ended and what your app did next. It writes down names of models and tools, places in your code, routes without ids, and counts. It never writes what people or models say, nor keys, and it sends nothing anywhere. With `--cut`, it changes the limit of tokens in the questions that your app makes. While a command runs, its notes stay in a temporary folder that only your user can read and that is deleted at the end.
