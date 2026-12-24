/** @type {import('tailwindcss').Config} */
export default {
  content: ["./src/**/*.{astro,ts}"],
  theme: {
    extend: {
      colors: {
        amethyst: "#9932CC",
        deep: "#4B1270",
        lilac: "#EAD0FF",
        ink: "#1F0A2E",
      },
      fontFamily: {
        sans: ["Familjen Grotesk Variable", "Helvetica Neue", "Arial", "sans-serif"],
      },
    },
  },
  plugins: [],
};
