ARG RUNTIME_IMAGE=debian:bookworm-slim

# ---- 构建阶段：编译 sandbox-web 与 sandbox-cli ----
FROM rust:1-bookworm AS builder
# 国内部署把 crates.io 换成 rsproxy 镜像（build.sh 传 RUST_SANDBOX_CN_MIRRORS=1）
ARG USE_CN_MIRRORS=0
RUN if [ "$USE_CN_MIRRORS" = "1" ]; then \
      printf '[source.crates-io]\nreplace-with = "rsproxy-sparse"\n[source.rsproxy-sparse]\nregistry = "sparse+https://rsproxy.cn/index/"\n' \
        > /usr/local/cargo/config.toml; \
    fi
WORKDIR /src
# 先拷贝清单以利用 Docker 层缓存（依赖不变就不重编）
COPY Cargo.toml ./
COPY crates/sandbox-core/Cargo.toml crates/sandbox-core/Cargo.toml
COPY crates/sandbox-web/Cargo.toml crates/sandbox-web/Cargo.toml
# 占位源码，先把依赖编出来
RUN mkdir -p crates/sandbox-core/src crates/sandbox-core/examples crates/sandbox-web/src \
 && echo "fn main(){}" > crates/sandbox-web/src/main.rs \
 && echo "" > crates/sandbox-core/src/lib.rs \
 && echo "fn main(){}" > crates/sandbox-core/examples/cli.rs \
 && cargo build --release --workspace --examples || true
# 拷贝真实源码再正式构建
COPY crates crates
RUN touch crates/sandbox-core/src/lib.rs crates/sandbox-web/src/main.rs \
 && cargo build --release -p sandbox-web \
 && cargo build --release -p sandbox-core --example cli

# ---- 运行阶段 ----
FROM ${RUNTIME_IMAGE}
ARG INSTALL_RUNTIME_PACKAGES=1
ARG USE_CN_MIRRORS=0
RUN if [ "$USE_CN_MIRRORS" = "1" ]; then \
      sed -i 's#deb.debian.org#mirrors.aliyun.com#g' /etc/apt/sources.list.d/debian.sources 2>/dev/null \
      || sed -i 's#deb.debian.org#mirrors.aliyun.com#g' /etc/apt/sources.list || true; \
    fi \
 && if [ "$INSTALL_RUNTIME_PACKAGES" = "1" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends gcc g++ python3 libc6-dev ca-certificates \
      && rm -rf /var/lib/apt/lists/*; \
    fi \
 && ln -sf /usr/bin/g++ /usr/bin/g++-9 \
 && ln -sf /usr/bin/gcc /usr/bin/gcc-9 \
 && test -x /usr/bin/g++ && test -x /usr/bin/gcc && test -x /usr/bin/python3
# 上面两条 g++-9 / gcc-9 软链只为兼容数据库里存量的 judgeProfile（命令写死了
# /usr/bin/g++-9，见 server/api/problem/judgeProfile.js 的 COMPILER_ALLOW）。
# 镜像里的实际编译器是 Debian 12 的 GCC 12，OJ 代码一律调用不带版本号的 g++ / gcc。
# 删这两条软链会让老题的自定义编译命令直接判 Judgement Failed。
COPY --from=builder /src/target/release/sandbox-web /usr/local/bin/sandbox-web
COPY --from=builder /src/target/release/examples/cli /usr/local/bin/sandbox-cli
COPY frontend /app/frontend
ENV FRONTEND_DIR=/app/frontend \
    SANDBOX_CLI=sandbox-cli \
    JOBS_ROOT=/tmp/sandbox-jobs \
    BIND=0.0.0.0:1145 \
    RUST_LOG=info
EXPOSE 1145
CMD ["sandbox-web"]
