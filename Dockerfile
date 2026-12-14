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

FROM eclipse-temurin:21-jre
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN mkdir -p /app/data /app/events && chown 10001:10001 /app/data /app/events
COPY --from=package /crypcloud.jar ./
ENV DATA_DIR=/app/data
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-jar","crypcloud.jar"]
