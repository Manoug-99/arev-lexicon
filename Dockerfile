FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY server ./server
COPY public ./public
COPY lexicon ./lexicon

ENV PORT=7860
EXPOSE 7860

CMD ["npm", "start"]
