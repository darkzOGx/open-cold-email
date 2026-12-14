import colors from "tailwindcss/colors";
import type { Config } from "tailwindcss";

const config: Config = {
  // JS conditions can look like important variants of our component classes.
  blocklist: ["!page", "!field", "!btn"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: { sans: ["Inter Variable", "Arial", "sans-serif"] },
      colors: {
        blue: { ...colors.violet, 600: "#7957eb", 500: "#9174ff", 400: "#b29aff" },
        background: "var(--background)",
        foreground: "var(--foreground)",
      },
    },
  },
  plugins: [],
};
export default config;
