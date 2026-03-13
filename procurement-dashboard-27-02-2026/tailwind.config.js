/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
     extend: {
      colors: {
        brand: {
          50:  "#f1f6ff",
          100: "#e7efff",
          200: "#cfe0ff",
          300: "#a7c6ff",
          400: "#7aa7ff",
          500: "#4f86ff",   // primary
          600: "#3b6ae6",
          700: "#2f55b8",
          800: "#274694",
          900: "#1f386f",
        },
        ink:   { DEFAULT: "#0f172a", soft: "#334155" },   // text
        line:  { DEFAULT: "#e5e7eb", soft: "#f1f5f9" },   // borders
        card:  { DEFAULT: "#ffffff", soft: "#fafafa" },   // surfaces
      },
      boxShadow: {
        card: "0 1px 2px rgba(16,24,40,.08), 0 8px 24px rgba(16,24,40,.06)",
        ring: "0 0 0 3px rgba(79,134,255,.25)",
      },
      borderRadius: {
        xl: "0.9rem",
        "2xl": "1.25rem",
      },
    },
  },
  plugins: [
    require("tailwindcss-animate"), // since you installed it
  ],
}
