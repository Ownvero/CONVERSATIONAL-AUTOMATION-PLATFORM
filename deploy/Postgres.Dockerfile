# Optional bundled runtime for named volumes owned by the upstream postgres
# user. Initialization never runs as root and needs no privilege switcher.
FROM postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67
RUN rm /usr/local/bin/gosu
USER postgres
