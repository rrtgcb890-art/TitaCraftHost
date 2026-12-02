FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY index.js ./
ENV NODE_ENV=production
EXPOSE 8787
# Docker socket access is highly privileged; run only on a dedicated, access-restricted host.
CMD ["npm", "start"]
