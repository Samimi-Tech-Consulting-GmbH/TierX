FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e

# Install curl and jq for api requests
RUN apk upgrade --no-cache && apk add --no-cache curl jq

WORKDIR /app
COPY init.sh .
RUN chmod +x init.sh

CMD ["/app/init.sh"]
