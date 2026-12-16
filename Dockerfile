FROM node:22-bookworm-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --no-audit
COPY web/ ./
RUN npm run build

FROM eclipse-temurin:21-jdk AS builder
WORKDIR /app/backend
COPY backend/ ./
COPY --from=web /app/web/dist ../web/dist
RUN --mount=type=cache,target=/root/.gradle,sharing=locked ./gradlew --no-daemon test bootJar

# CI overrides this stage with the checked JAR via --build-context package=...
FROM scratch AS package
COPY --from=builder /app/backend/build/libs/crypcloud.jar /crypcloud.jar

FROM eclipse-temurin:21-jdk AS runtime
RUN jlink --add-modules java.se,jdk.httpserver,jdk.crypto.ec,jdk.unsupported,jdk.management,jdk.naming.dns,jdk.zipfs,jdk.security.auth,jdk.charsets,jdk.localedata,jdk.jfr \
    --include-locales=en,ko --strip-debug --no-header-files --no-man-pages \
    --compress=zip-1 --output /rootfs/opt/java

FROM eclipse-temurin:21-jdk AS media
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=runtime /rootfs/opt/java /opt/jre
# Resolve the loader and shared libraries on the target architecture.
RUN set -eu; \
    mkdir -p /rootfs/tmp /rootfs/app/data /rootfs/app/events; \
    chmod 1777 /rootfs/tmp; \
    chown 10001:10001 /rootfs/app/data /rootfs/app/events; \
    export LD_LIBRARY_PATH=/opt/jre/lib:/opt/jre/lib/server; \
    # The server uses headless AWT. X11 and the desktop splash screen require libXtst.
    find /opt/jre/lib -name "*.so" ! -name libawt_xawt.so ! -name libjawt.so ! -name libsplashscreen.so -print0 \
      | xargs -0 ldd /usr/bin/ffmpeg /usr/bin/ffprobe /opt/jre/bin/java > /deps; \
    if grep 'not found' /deps; then exit 1; fi; \
    awk '/=> \/usr\/|=> \/lib/ {print $3} $1 ~ /^\/.*ld-linux/ {print $1}' /deps \
      | sort -u | xargs cp -L --parents -t /rootfs; \
    cp -a --parents /usr/bin/ffmpeg /usr/bin/ffprobe /etc/ssl/certs /etc/passwd /etc/group \
      /usr/share/zoneinfo /usr/share/doc /rootfs

FROM scratch
COPY --from=media /rootfs/ /
COPY --from=runtime /rootfs/ /
WORKDIR /app
COPY --from=package /crypcloud.jar ./
ENV JAVA_HOME=/opt/java PATH=/opt/java/bin:/usr/bin DATA_DIR=/app/data LANG=C.UTF-8
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-jar","crypcloud.jar"]
