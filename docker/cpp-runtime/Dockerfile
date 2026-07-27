FROM debian:bookworm-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      g++ \
      libc6-dev \
      ca-certificates \
      coreutils && \
    rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 1000 sandbox && \
    mkdir -p /workspace /input /objects && \
    chown -R sandbox:sandbox /workspace /input /objects

COPY runner.sh /usr/local/bin/cpp-runner
RUN chmod 0755 /usr/local/bin/cpp-runner

WORKDIR /workspace
USER sandbox

CMD ["sleep", "infinity"]
