// Cherry Leads Configuration
// API key for Google Gemini AI (used for owner name extraction)
const GEMINI_API_KEY = "AIzaSyCNKzu8RIFkLTrt6V1uebN9cPcd59SRbBg";
const GEMINI_MODEL = "gemini-1.5-flash"; // Stable model with higher rate limits

// API endpoint
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
