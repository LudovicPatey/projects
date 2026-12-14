// The async module in the document head starts this while Vue and the app load.
// Importing the same module from main.js reuses the initial request.
import { api } from './api.js';

export const session = api.get('api/me').catch(() => null);
