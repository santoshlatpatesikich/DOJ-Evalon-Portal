import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import apiRouter from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', true);
app.use(
  cors({
    origin: config.clientOrigin,
    credentials: true,
  })
);
app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'elavon-lightbox-api',
    environment: config.elavon.isDemo ? 'demo' : 'live',
    boxEnabled: config.box.enabled,
  });
});

app.use('/api', apiRouter);

const clientDist = path.resolve(__dirname, '../../client/dist');
app.use(express.static(clientDist));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => {
    if (err) next();
  });
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  console.error('[api-error]', err.message);
  res.status(status).json({
    ok: false,
    error: err.message || 'Internal server error',
  });
});

app.listen(config.port, () => {
  console.log(`Elavon API listening on http://localhost:${config.port}`);
  console.log(`Converge environment: ${config.elavon.isDemo ? 'demo' : 'live'}`);
  console.log(`CORS origin: ${config.clientOrigin}`);
});
