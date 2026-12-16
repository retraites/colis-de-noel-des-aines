FROM node:24-bookworm-slim AS construction
WORKDIR /panier
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /panier
COPY --from=construction /panier/out ./out
COPY --from=construction /panier/portable ./portable
COPY --from=construction /panier/lib ./lib
COPY --from=construction /panier/public/donnees ./public/donnees
COPY --from=construction /panier/data/lexique-seniors.json ./data/lexique-seniors.json
RUN mkdir -p /panier/prive && chown node:node /panier/prive
USER node
ENV HOST=0.0.0.0 PORT=8080 PANIER_DB=/panier/prive/redaction.sqlite
VOLUME ["/panier/prive"]
EXPOSE 8080
CMD ["node", "portable/serveur.mjs"]
