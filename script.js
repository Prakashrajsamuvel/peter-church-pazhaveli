
const languageToggle = document.getElementById("languageToggle");
const menuToggle = document.getElementById("menuToggle");
const navigation = document.getElementById("navigation");

let currentLanguage = "en";

// Switch between English and Tamil
function setLanguage(language) {
  currentLanguage = language;

  document.documentElement.lang = language;
  document.body.lang = language;

  document.querySelectorAll("[data-en][data-ta]").forEach((element) => {
    element.textContent =
      language === "ta"
        ? element.dataset.ta
        : element.dataset.en;
  });

  languageToggle.textContent = language === "en" ? "தமிழ்" : "English";

  languageToggle.setAttribute(
    "aria-label",
    language === "en"
      ? "Switch language to Tamil"
      : "Switch language to English"
  );

  // Close mobile navigation after switching language
  navigation.classList.remove("open");
  menuToggle.setAttribute("aria-expanded", "false");
}

// Language switcher
languageToggle.addEventListener("click", () => {
  setLanguage(currentLanguage === "en" ? "ta" : "en");
});

// Mobile menu
menuToggle.addEventListener("click", () => {
  const isOpen = navigation.classList.toggle("open");

  menuToggle.setAttribute("aria-expanded", String(isOpen));
  menuToggle.setAttribute(
    "aria-label",
    isOpen ? "Close menu" : "Open menu"
  );
});

// Close mobile menu when a navigation link is clicked
navigation.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    navigation.classList.remove("open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open menu");
  });
});

// Automatically update the copyright year
document.getElementById("year").textContent = new Date().getFullYear();

// Start in English
setLanguage("en");

const galleryImages = Array.from(
  document.querySelectorAll("[data-gallery-image]")
);

const lightbox = document.getElementById("lightbox");
const lightboxImage = document.getElementById("lightboxImage");
const lightboxCounter = document.getElementById("lightboxCounter");
const lightboxClose = document.getElementById("lightboxClose");
const lightboxPrev = document.getElementById("lightboxPrev");
const lightboxNext = document.getElementById("lightboxNext");

let galleryIndex = 0;
let previousFocus = null;

function showGalleryImage(index) {
  galleryIndex =
    (index + galleryImages.length) % galleryImages.length;

  const selected = galleryImages[galleryIndex];

  lightboxImage.src = selected.src;
  lightboxImage.alt = selected.alt;
  lightboxCounter.textContent =
    `${galleryIndex + 1} / ${galleryImages.length}`;
}

function openLightbox(index) {
  if (!galleryImages.length) return;

  previousFocus = document.activeElement;
  showGalleryImage(index);

  lightbox.classList.add("open");
  lightbox.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  lightboxClose.focus();
}

function closeLightbox() {
  lightbox.classList.remove("open");
  lightbox.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";

  if (previousFocus) previousFocus.focus();
}

galleryImages.forEach((image, index) => {
  image.addEventListener("click", () => openLightbox(index));
});

lightboxClose.addEventListener("click", closeLightbox);

lightboxPrev.addEventListener("click", () => {
  showGalleryImage(galleryIndex - 1);
});

lightboxNext.addEventListener("click", () => {
  showGalleryImage(galleryIndex + 1);
});

lightbox.addEventListener("click", (event) => {
  if (event.target === lightbox) closeLightbox();
});

document.addEventListener("keydown", (event) => {
  if (!lightbox.classList.contains("open")) return;

  if (event.key === "Escape") closeLightbox();
  if (event.key === "ArrowLeft") showGalleryImage(galleryIndex - 1);
  if (event.key === "ArrowRight") showGalleryImage(galleryIndex + 1);
});


// Close the mobile menu with Escape and when tapping outside the header.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && navigation.classList.contains("open")) {
    navigation.classList.remove("open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open menu");
    menuToggle.focus();
  }
});
document.addEventListener("click", (event) => {
  const header = document.querySelector(".header");
  if (header && !header.contains(event.target) && navigation.classList.contains("open")) {
    navigation.classList.remove("open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open menu");
  }
});

// Mark the current section in the navigation for clearer orientation.
const observedSections = Array.from(document.querySelectorAll("main section[id]"));
const navLinks = Array.from(navigation.querySelectorAll('a[href^="#"]'));
if ("IntersectionObserver" in window) {
  const sectionObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      navLinks.forEach((link) => {
        if (link.getAttribute("href") === `#${entry.target.id}`) {
          link.setAttribute("aria-current", "location");
        } else {
          link.removeAttribute("aria-current");
        }
      });
    });
  }, { rootMargin: "-25% 0px -60% 0px", threshold: 0 });
  observedSections.forEach((section) => sectionObserver.observe(section));
}
