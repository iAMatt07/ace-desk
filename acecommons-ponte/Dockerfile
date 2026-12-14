FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY servidor.js ./
COPY publico ./publico
USER node
EXPOSE 8795
CMD ["node", "servidor.js"]
