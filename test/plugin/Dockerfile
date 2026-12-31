# A clean Ubuntu machine with Node 24 and Claude Code, no checkout of the repository. test/plugin/run.sh builds and runs it.
FROM ubuntu:24.04
ARG NODE_VERSION=24.12.0
ARG CLAUDE_CODE_VERSION=2.1.322
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git xz-utils python3 sudo && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" | tar -xJ -C /usr/local --strip-components=1
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"
RUN useradd -m -s /bin/bash parent && echo "parent ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/parent
COPY app.tar /srv/app.tar
COPY clean-machine.sh /usr/local/bin/clean-machine.sh
USER parent
WORKDIR /home/parent
CMD ["/usr/local/bin/clean-machine.sh"]
