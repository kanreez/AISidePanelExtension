# Cat Facts & Gallery

A dynamic, interactive webpage about cats featuring fascinating facts, an image gallery, and smooth animations.

## Features

- **Fascinating Facts Section**: 6 categorized cat facts with animated counters
- **Cat Image Gallery**: Beautiful cat photographs from Unsplash
- **Interactive Elements**:
  - "Load More Images" button to fetch additional gallery photos
  - "Random Fact" button for a surprise fact
  - Image modal preview when clicking fact cards
- **Smooth Animations**:
  - Floating background shapes
  - Card hover effects (lift + scale up)
  - Image zoom on card hover
  - Button gradient hover animations
  - Staggered entrance animations on scroll
- **Responsive Design**: Works beautifully on mobile and desktop
- **Accessibility**: Respects `prefers-reduced-motion`, proper alt text, keyboard navigable

## Pages

### Facts Section (Top)
Displays 6 cat facts categorized by topic:
- History (ancient domestication)
- Biology (sleep patterns)
- Anatomy (unique nose prints)
- Behavior (righting reflex)
- Senses (whisker navigation)
- Communication (purring frequency)

### Gallery Section (Bottom)
Showcases 6 cat breed photographs that can be loaded more via button.

## How to View

1. **Double-click** `cats.html` to open in your default browser
2. Or run: `start cats.html` from the project directory
3. Or drag `cats.html` into any browser window

## Interaction Guide

| Action | Result |
|--------|--------|
| Click fact card | Opens image modal with cat photo |
| Click "Load More Images" | Adds 3 more gallery photos |
| Click "Random Fact" | Shows a random fact card |
| Hover over cards | Card lifts and scales up |
| Hover over buttons | Gradient animation effect |
| Press Escape | Closes modal |
| Scroll | Elements animate into view |

## Technologies Used

- HTML5 with semantic markup
- CSS3 with custom properties, gradients, and animations
- Vanilla JavaScript (no libraries)
- Unsplash API for cat images
- IntersectionObserver for scroll animations
- CSS `prefers-reduced-motion` media query

## File Structure

```
project/
├── cats.html       # Main HTML file with embedded CSS/JS
├── hello.txt       # Setup verification file
├── done.txt        # Task completion marker
└── README.md       # This file
```

## Customization

To add more facts or images:
- Edit the `catFacts` array in the script section
- Add image URLs to the `catImageUrls` or `galleryCats` arrays
- Modify color schemes via the `:root` CSS variables