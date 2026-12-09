FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY client-authority ./client-authority
COPY client-clinic ./client-clinic
COPY client-patient ./client-patient
COPY client-verifier ./client-verifier
COPY client-telemetry ./client-telemetry
COPY contracts ./contracts

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

EXPOSE 8080

CMD ["node", "server/prod.mjs"]
