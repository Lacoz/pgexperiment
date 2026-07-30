FROM elixir:1.18-alpine

RUN apk add --no-cache build-base git

WORKDIR /app
COPY mix.exs mix.lock* ./
RUN mix local.hex --force && mix local.rebar --force
ENV MIX_ENV=prod
RUN mix deps.get && mix deps.compile

COPY lib ./lib
COPY config ./config
RUN mix compile

ENV PORT=3006
EXPOSE 3006
CMD ["mix", "run", "--no-halt"]
