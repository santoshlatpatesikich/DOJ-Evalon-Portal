import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const elavonEnv = (process.env.ELAVON_ENV || 'demo').toLowerCase();
const isDemo = elavonEnv !== 'live' && elavonEnv !== 'production';

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  elavon: {
    isDemo,
    merchantId: process.env.ELAVON_MERCHANT_ID || '',
    userId: process.env.ELAVON_USER_ID || '',
    pin: process.env.ELAVON_PIN || '',
    defaultAmount: process.env.ELAVON_DEFAULT_AMOUNT || '10.00',
    tokenUrl: isDemo
      ? 'https://api.demo.convergepay.com/hosted-payments/transaction_token'
      : 'https://api.convergepay.com/hosted-payments/transaction_token',
    scriptUrl: isDemo
      ? 'https://api.demo.convergepay.com/hosted-payments/PayWithConverge.js'
      : 'https://api.convergepay.com/hosted-payments/PayWithConverge.js',
  },
  box: {
    enabled: String(process.env.BOX_ENABLED || 'true').toLowerCase() !== 'false',
    folderId: process.env.BOX_FOLDER_ID || '0',
    accessToken: process.env.BOX_ACCESS_TOKEN || '',
    clientId: process.env.BOX_CLIENT_ID || '',
    clientSecret: process.env.BOX_CLIENT_SECRET || '',
    userId: process.env.BOX_USER_ID || '',
    enterpriseId: process.env.BOX_ENTERPRISE_ID || '',
    jwtKeyId: process.env.BOX_JWT_KEY_ID || '',
    privateKeyPath: process.env.BOX_PRIVATE_KEY_PATH
      ? path.resolve(__dirname, '../..', process.env.BOX_PRIVATE_KEY_PATH.replace(/^\.\//, ''))
      : '',
    privateKeyPassphrase: process.env.BOX_PRIVATE_KEY_PASSPHRASE || '',
    // Enterprise metadata template applied to intake PDFs (must match Box schema).
    metadataScope: process.env.BOX_METADATA_SCOPE || 'enterprise',
    metadataTemplate: process.env.BOX_METADATA_TEMPLATE || 'hsrFiling',
  },
  transactionsDir: path.resolve(__dirname, '../data/transactions'),
};
