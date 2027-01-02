# Stage 1: Build static web UI
FROM node:26.15.1-bookworm-slim AS web-builder
WORKDIR /app/web
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY web/ ./
RUN pnpm build

# Stage 2: Build Rust release binary
FROM rust:1.100.1-bookworm AS rust-builder
# The official Bookworm images can lag the compiler release pinned in mise.toml.
ENV RUSTUP_TOOLCHAIN=1.101.0
RUN rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal --no-self-update
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
RUN cargo build --locked --release --bin hiking && mkdir -p /data && chown 65532:65532 /data

# Stage 3: Minimal runtime (~35-45 MB, includes glibc + ca-certificates)
FROM gcr.io/distroless/cc-debian12:nonroot
WORKDIR /app
COPY --from=rust-builder --chown=65532:65532 /data /data
COPY --from=rust-builder /app/target/release/hiking /usr/local/bin/hiking
COPY --from=web-builder /app/web/dist /app/web/dist

ENV BIND=0.0.0.0:8080
ENV DB_PATH=/data/hiking.db
ENV WEB_DIR=/app/web/dist

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/hiking"]
