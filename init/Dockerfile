FROM alpine:3.25.1

# Install curl and jq for api requests
RUN apk upgrade --no-cache && apk add --no-cache curl jq

WORKDIR /app
COPY init.sh .
RUN chmod +x init.sh

CMD ["/app/init.sh"]
