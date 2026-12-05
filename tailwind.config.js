/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        dy: {
          bg: "#161823",
          surface: "#1E202E",
          card: "#252836",
          border: "#2F3242",
          accent: "#FE2C55",
          text: "#F2F3F7",
          muted: "#9A9DB0",
        },
      },
    },
  },
  plugins: [],
};
