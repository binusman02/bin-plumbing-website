export interface NavItem {
  name: string;
  href: string;
  badge?: string;
}

/**
 * FlowGuard's Google Maps listing ("FlowGuard Plumbing Enterprise", Hotoro, Kano).
 * Coordinates and plus code read from the live listing, so the map pin is exact
 * and does not depend on how an address string happens to geocode.
 */
export const COMPANY_LOCATION = {
  label: "FlowGuard Plumbing Enterprise",
  lat: 11.9682984,
  lng: 8.592834,
  plusCode: "XH9V+84 Kano",
  placeUrl:
    "https://www.google.com/maps/place/FlowGuard+Plumbing+Enterprise/@11.9682984,8.592834,17z",
  directionsUrl:
    "https://www.google.com/maps/dir/?api=1&destination=11.9682984,8.592834",
  embedUrl:
    "https://maps.google.com/maps?q=FlowGuard%20Plumbing%20Enterprise%4011.9682984%2C8.592834&z=17&hl=en&output=embed",
} as const;

/** Embedded map centred on FlowGuard's pin at any zoom (17 = street, 12 = city). */
export function companyMapEmbedUrl(zoom: number): string {
  return `https://maps.google.com/maps?q=FlowGuard%20Plumbing%20Enterprise%40${COMPANY_LOCATION.lat}%2C${COMPANY_LOCATION.lng}&z=${zoom}&hl=en&output=embed`;
}

export const COMPANY = {
  name: "FlowGuard Plumbing Enterprises",
  shortName: "FlowGuard Plumbing",
  tagline: "Reliable Solutions, Lasting Quality",
  heroHeadline: "Reliable Plumbing Services, Coordinated with Care.",
  heroSubheadline:
    "Tell us what you need. Our team reviews your request and helps coordinate an experienced plumbing professional for the job.",
  navigation: [
    { name: "Home", href: "/" },
    { name: "Services", href: "/services" },
    { name: "Guides", href: "/en/blog" },
    { name: "How It Works", href: "/how-it-works" },
    { name: "About", href: "/about" },
    { name: "Track Request", href: "/tracking" },
    { name: "Contact", href: "/contact" },
  ] as NavItem[],
  footerLinks: [
    { name: "Request a Plumber", href: "/request" },
    { name: "Track Your Request", href: "/tracking" },
    { name: "Plumbing Guides (English)", href: "/en/blog" },
    { name: "Labaran Famfo (Hausa)", href: "/ha/blog" },
    { name: "Kano Service Areas", href: "/areas" },
    { name: "How It Works", href: "/how-it-works" },
    { name: "Join as a Plumber", href: "/join-as-plumber" },
    { name: "Frequently Asked Questions", href: "/faq" },
  ] as NavItem[],
  legalLinks: [
    { name: "Terms & Conditions (Draft)", href: "/terms" },
    { name: "Privacy Policy (Draft)", href: "/privacy" },
    { name: "Frequently Asked Questions", href: "/faq" },
  ] as NavItem[],
};
