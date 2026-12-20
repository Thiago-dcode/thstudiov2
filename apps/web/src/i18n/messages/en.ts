const messages = {
  seo: {
    founderRole:
      "Founder — artist, photographer, filmmaker and software engineer",

    homePageName: "A11STUDIO — Showcase Your Art & Grow Your Creative Career",

    organizationDescription:
      "A11STUDIO is a platform built exclusively for artists to showcase their work, attract clients and build sustainable creative careers. Our mission is to make a living from art more accessible.",

    defaultTitle: "A11STUDIO — Where Art Comes First",

    defaultDescription:
      "Showcase your artwork, create professional portfolios and grow your creative career with A11STUDIO. You focus on creating, and we take care of the rest.",
  },
  landing: {
    scrollToNextSection: "Scroll to next section",
    metadata: {
      title: "A11STUDIO — Showcase Your Art & Grow Your Creative Career",
      description:
        "A platform built exclusively for artists to showcase their work, attract clients and make a living from their art. Free to start, no card required.",
    },
    hero: {
      srTitle:
        "A11STUDIO — A platform for artists to showcase their work and grow their creative careers.",
      titlePrefix: "Let your",
      titleAccentWords: ["art", "vision", "craft", "work", "story"],
      titleConnector: "be",
      titleDiscoverWords: [
        "shared",
        "noticed",
        "revealed",
        "found",
        "discovered",
      ],
      subtitle:
        "A11STUDIO exists to help you make a living from your art. You focus on creating, and we'll take care of the rest.",
      waitList: {
        hook: "Join the waitlist to get early access to the app.",
        label: "Join the artist waitlist",
        placeholder: "Enter your email address",
        button: "Join waitlist",
        buttonPending: "Joining...",
        hint: "Join the waitlist and become one of the first to get into A11STUDIO.",
        hintTooltip:
          "Join the waitlist and become one of our early access members, unlocking exclusive benefits. Spots are limited, and once we reach capacity, the waitlist will close. <learnMore>Learn how it works</learnMore>",
        successToast: "You are on the waitlist. We will keep you posted.",
        successTitle: "Just one step more: confirm your email.",
        successMessage:
          "We sent you a confirmation email. Open it and click the link to secure your early access spot.",
        successReserveMessage:
          "We’ll reserve your email after you validate it.",
        alreadyExists:
          "{email} is already on the waitlist. Check your email. If this looks wrong, <supportLink>contact support</supportLink>.",
        dialog: {
          title: "Registration is closed for now",
          description:
            "A11STUDIO is in early access and spots are limited. Join the waitlist and we will email you a personal invite as soon as your spot opens. It's free and takes a few seconds.",
          stepsTitle: "What happens next",
          steps: [
            {
              title: "Enter your email.",
              description: "We send you a confirmation message right away.",
            },
            {
              title: "Confirm your email.",
              description:
                "Click the link in that message. Your place in line is only reserved after you confirm.",
            },
            {
              title: "Get your invite.",
              description:
                "When it's your turn, we email you a personal link to create your account. The earlier you confirm, the better your early-access benefits.",
            },
          ],
          learnMore: "Read the full waitlist FAQ",
        },
      },
    },
    microcopy: {
      earlyAccess: "Early access",
      free: "Free to start · No credit card required",
    },
    firstMinutes: {
      badge: "How it works",
      title: "Your first 15 minutes on A11STUDIO",
      lead: "From a folder of work to a portfolio clients can find, in about 15 minutes. A11STUDIO is fast by default, so your time goes into your art, not the setup.",
      /** Phones: the button under each step that moves on to the next one. */
      nextStep: "Next step",
      /** The last "next step" link: it leads to the published result. */
      seeResult: "See the result",
      /** The "About this demo" link above each step's demo (its body is the step's `demoNote`). */
      demoNote: {
        label: "About this demo",
        title: "Just a taste",
      },
      steps: [
        {
          time: "00:00",
          title: "Upload your best work",
          description:
            "Drop in a batch and set its folder, location and categories just once. Organized from minute one.",
          demo: "upload",
          demoNote:
            "Nothing is uploaded here. The real upload dialog has more options, so every batch goes up exactly the way you want.",
          imageAlt: "An interactive preview of the A11STUDIO upload dialog",
        },
        {
          time: "03:00",
          title: "You get your own library",
          description:
            "Move a whole batch into folders, edit it or delete it in one go. Less time organizing, more time creating.",
          demo: "library",
          demoNote:
            "This demo shows only a few of the library's features. The real library gives you a full set of tools to speed up your work.",
          imageAlt:
            "An interactive preview of the A11STUDIO library: select work and move it into folders",
        },
        {
          time: "07:00",
          title: "Let A11STUDIO handle the technical side",
          description:
            "A11STUDIO reads your art and writes accurate metadata to help it show up in Google Search. You upload, we take care of the rest.",
          demo: "metadata",
          demoNote:
            "These results were written in advance for one piece. In A11STUDIO, AI writes them for your own work, and you can edit every word.",
          imageAlt:
            "An interactive preview of AI writing a title, description and alt text for a piece of work",
        },
        {
          time: "10:00",
          title: "Create your portfolio",
          description:
            "Pick your strongest work, drag it into the order you want and try each layout. No code, and you can change it anytime.",
          demo: "portfolio",
          demoNote:
            "This demo uses a few sample pieces and only the basics. The real editor gives you more tools to shape how your work is presented.",
          imageAlt:
            "An interactive preview of a portfolio: reorder the work and switch between masonry, uniform and column layouts",
        },
        {
          time: "15:00",
          title: "Show it to the world",
          description:
            "Your work gets its own address, like <link>this one</link>. One link to share anywhere. Behind the scenes, A11STUDIO has understood your work and written accurate metadata to help it show up in Google Search.",
          demo: "showcase",
          demoNote:
            "This is only a preview. Your real portfolio is published at its own address, ready to share.",
          imageAlt:
            "A preview of the published portfolio, with the order and layout chosen in the previous step",
        },
      ],
      /** The interactive upload dialog in step 1: one popup per part of the dialog. */
      uploadDemo: {
        /** Sample values shown in the mock dialog. */
        exampleFolder: "Lanzarote 2026",
        exampleCategory: "Landscape",
        hotspots: {
          header: {
            title: "Fifty per batch, as many batches as you like",
            body: "Add up to 50 pieces at a time, images or videos. Got more? Start another batch right after.",
          },
          files: {
            title: "Edit any file before it goes up",
            body: "Open any piece to give it its own title, description, place or categories. Only that piece changes.",
          },
          folder: {
            title: "Straight into the right folder",
            body: "Choose where this batch goes, or make a new folder right here.",
          },
          compression: {
            title: "Sharper or lighter, your call",
            body: "Choose more detail or lighter files that load fast, for the whole batch or piece by piece. Included in paid plans.",
          },
          location: {
            title: "Say where, once",
            body: "Add the place for the whole batch, so people can find your work by location.",
          },
          categories: {
            title: "Up to five categories",
            body: "Say what it shows or its style. Leave it empty and AI picks them for you.",
          },
          ai: {
            title: "Let AI do the writing",
            body: "Titles and descriptions, written for you. Anything you wrote stays as it is.",
          },
          upload: {
            title: "Upload and keep going",
            body: "Files upload in the background, so you can keep working or start the next batch.",
          },
        },
      },
      /** The library demo in step 2: the folder names, the hint and the reset link. */
      libraryDemo: {
        hint: "Select your work, then move it all at once.",
        selectAll: "Select all",
        startOver: "Start over",
        /** Popovers on the bar's Edit and Delete: the demo explains them instead of doing them. */
        edit: {
          title: "Edit them all at once",
          body: "Change the title, categories or location of all the selected work in one go, ideal for work that shares the same traits. You can also have AI write their metadata.",
        },
        delete: {
          title: "Delete in one go",
          body: "Remove all the selected work at once. You confirm first, and deleted work also leaves your portfolios and collections.",
        },
        folders: {
          lanzarote: "Lanzarote 2026",
          portraits: "Portraits",
        },
      },
      /** The AI metadata demo in step 3: a fixed set of results for one piece. */
      metadataDemo: {
        imageAlt:
          "A happy brindle dog with tall ears and its tongue out, two dogs behind it on the grass",
        generate: "Generate metadata with AI",
        again: "Generate again",
        generating: "Writing…",
        empty: "Press the button and see what AI writes for this piece.",
        fields: {
          title: "Title",
          description: "Description",
          alt: "Alt text",
          filename: "File name",
          categories: "Categories",
        },
        /** Real category names (same as the categories seed). */
        categories: {
          pet: "Pet Photography",
          dog: "Dog",
          joyful: "Joyful",
          outdoor: "Outdoor",
          naturalLight: "Natural Light",
          closeUp: "Close-up",
          lowAngle: "Low Angle",
          shallowDepth: "Shallow Depth of Field",
          animal: "Animal",
          plant: "Plant",
        },
        /** Same order as `VARIATIONS` in `metadata-demo.tsx` (file names and categories live there). */
        variations: [
          {
            title: "Pet Photography — Happy Dog with Pricked Ears",
            description:
              "A brindle dog with tall pricked ears smiles at the lens, tongue out, while two dogs wander through the sunlit garden behind.",
            alt: "Brindle dog with large upright ears and tongue out looking at the camera, two blurred dogs on the grass behind it.",
          },
          {
            title: "Low-Angle Dog Portrait in a Green Garden",
            description:
              "Shot from low down, a cheerful dark-coated dog fills the frame against soft green foliage and a dreamy, blurred background.",
            alt: "Close-up of a smiling dark brown dog wearing a collar, standing on grass with trees and two other dogs out of focus.",
          },
          {
            title: "Joyful Dog Portrait in Natural Light",
            description:
              "Warm daylight catches the glowing ears and grey muzzle of a happy dog, framed close with two companions softly blurred behind.",
            alt: "Happy grey-muzzled dog with sunlit orange-tinted ears, mouth open, in a green garden with two dogs in the background.",
          },
          {
            title: "Pricked Ears and a Big Smile — Pet Portrait",
            description:
              "An expressive close-up of a brindle dog meeting the camera head-on, its pink tongue and alert ears set against lush greenery.",
            alt: "Front view of a brindle dog with pointed ears and pink tongue out, wearing a dark collar, outdoors among trees.",
          },
          {
            title: "Outdoor Pet Photography — Three Dogs in the Sun",
            description:
              "A friendly dark dog poses up close while a golden dog and a small brown dog explore the grass in bright afternoon sun.",
            alt: "Dark dog in focus in the foreground; a large cream dog and a small brown dog walk on the grass behind it.",
          },
          {
            title: "Shallow Depth of Field Dog Portrait",
            description:
              "Sharp on the nose and whiskers, soft everywhere else: a happy dog stands out from a creamy green background and its playmates.",
            alt: "Close-up of a dog's face with sharp whiskers and nose, tongue out, against a soft green background with blurred dogs.",
          },
          {
            title: "Happy Brindle Dog — Close-Up Pet Portrait",
            description:
              "A close, low portrait of a brindle dog with amber eyes and a relaxed open-mouth smile, surrounded by lush greenery.",
            alt: "Brindle dog with amber eyes, upright ears and open mouth looking straight at the camera in a leafy garden.",
          },
          {
            title: "Dog Portrait with Sunlit Ears",
            description:
              "Backlit by the sun, the thin ears of a smiling dog glow red and orange, a playful detail in this warm outdoor pet portrait.",
            alt: "Smiling dog with sunlight shining through its tall ears, tongue out, standing on grass with trees behind.",
          },
          {
            title: "Garden Pet Photography — Curious Smiling Dog",
            description:
              "A curious dog leans toward the camera with a wide grin, while two other dogs carry on with their afternoon in the green garden.",
            alt: "Dog with pointed ears facing the camera with its mouth open, two other dogs and palm-like plants behind.",
          },
          {
            title: "Playful Dog Portrait Among Green Trees",
            description:
              "Bright, natural and full of character: a happy dog with a dark collar looks straight into the lens on a sunny day outdoors.",
            alt: "Happy dark-coated dog with a dark collar looking into the camera, tongue out, with green trees and grass behind.",
          },
        ],
      },
      /** The portfolio demo in step 4: drag to reorder, switch layouts. */
      portfolioDemo: {
        hint: "Drag a piece by its handle to reorder it.",
        layout: "Layout",
        layouts: {
          masonry: "Masonry",
          uniform: "Uniform",
          columns: "Columns",
        },
        dragLabel: "Reorder piece {number}",
        photoLabel: "Piece {number}",
      },
      /** The published portfolio in step 5, built from what was arranged in step 4. Made-up title and description. */
      showcaseDemo: {
        title: "Light & Distance",
        description:
          "Travel photography from coastlines, cities and quiet roads, shot in natural light and arranged to be seen slowly.",
        /** Shown in the fake address bar: a11studio.com/{username}/portfolios/{slug}. */
        username: "your-name",
        slug: "light-and-distance",
      },
    },
    valuePillars: {
      /** Editorial metadata label above the headline (`VALUES / 002`). */
      label: "Values",
      cta: "Bring your art",
      items: [
        {
          title: "Just Art",
          description:
            "A place for art, and nothing else. No noise, no distractions.",
        },
        {
          title: "Intelligence",
          description:
            "AI quietly handles the boring, technical stuff. You focus on creating.",
        },
        {
          title: "Focus",
          description:
            "Your only job is to share your best work. We take care of the rest.",
        },
        {
          title: "Specialty",
          description:
            "One portfolio per {specialty}. Clients see exactly what to hire you for.",
        },
        {
          title: "Quality",
          description:
            "We value quality over quantity — take your time to upload your best work.",
        },
        {
          title: "Direct",
          description:
            "Clients write to you straight from your page. {No middlemen} in between.",
        },
        {
          title: "No Algorithms",
          description:
            "No more {algorithm burnout}. No feeds, no games, no chasing engagement.",
        },
        {
          title: "Ownership",
          description:
            "Your work stays {yours}. Full rights to every image you upload.",
        },
        {
          title: "Simplicity",
          description:
            "As easy to update as a social post. No coding, no configuration.",
        },
        {
          title: "Craftsmanship",
          description:
            "Built for quality first, always. Great art deserves great presentation.",
        },
        {
          title: "Discovery",
          description:
            "Be found by the clients who matter. Visibility earned by talent, not algorithms.",
        },
        {
          title: "Time",
          description:
            "All your energy goes into your {art}, not into social media.",
        },
        {
          title: "Credibility",
          description:
            "A professional presence, without the technical hassle. Trusted by clients from the first visit.",
        },
        {
          title: "Elegance",
          description:
            "A minimal space where your art takes center stage. Nothing competes for attention.",
        },
      ],
    },
    featuredArtists: {
      header: {
        badge: "Discover",
        title: "Artists you can connect with today",
        description:
          "Every portfolio is a direct line between artist and client. Browse, discover, and start a conversation.",
      },
      browseAll: "Browse All Artists",
    },
    featuredPortfolio: {
      badge: "Portfolios",
      title: "Beautiful by default.",
      by: "By",
      works: "{count, plural, one {# work} other {# works}}",
      layouts: {
        masonry: "Masonry layout",
        uniform: "Uniform layout",
        columns: "Column layout",
      },
      viewFull: "View the full portfolio",
    },
    cta: {
      badge: "There's room for your work here",
      title: "Be an <strike>influencer</strike> artist.",
      description:
        "No feed to feed. No algorithm to please. Just your best work, in a place that does it justice.",
      earlyAccessNote:
        "A11STUDIO is in early access. Artists who join from the waitlist get 3 months free on our top plan.",
      button: "Create Your Portfolio",
      waitListButton: "Bring your art",
    },
  },
  forDiscipline: {
    photographers: {
      metadata: {
        title: "Free Photography Portfolio Website | A11STUDIO",
        description:
          "Create a free professional photography portfolio, showcase your best work, present your services and attract potential clients. No coding or hosting required.",
      },
      hero: {
        label: "For photographers",
        title: "Turn your photography into opportunities",
        lead: "Showcase your best work, present your services and make it easier for clients to discover and contact you. A11STUDIO handles the technical complexity so you can focus on what you love — photography.",
        seeExamples: "Explore real portfolios",
      },
      examples: {
        badge: "Examples",
        title: "Different photographers. Unique perspectives.",
        description:
          "Explore real photography portfolios created by artists on A11STUDIO. See how each photographer presents their work, expresses their identity and builds their professional presence.",
        viewAll: "Explore all portfolios",
      },
      specialties: {
        badge: "Specialties",
        title: "Every photographic discipline deserves its own space",
        description:
          "Whether you specialise in one discipline or work across several, create dedicated portfolios that showcase your expertise and help potential clients find the right photographer for their needs.",
        items: [
          { slug: "portrait-photography", label: "Portrait" },
          { slug: "wedding-event-photography", label: "Weddings" },
          {
            slug: "fashion-editorial-photography",
            label: "Fashion & editorial",
          },
          {
            slug: "product-commercial-photography",
            label: "Product & commercial",
          },
          { slug: "aerial-drone-photography", label: "Aerial & drone" },
          {
            slug: "documentary-street-photography",
            label: "Documentary & street",
          },
          {
            slug: "architecture-real-estate-photography",
            label: "Architecture & real estate",
          },
          { slug: "landscape-nature-photography", label: "Landscape & nature" },
          { slug: "pet-photography", label: "Pets" },
          { slug: "event-photography", label: "Events" },
          { slug: "automotive-photography", label: "Automotive" },
        ],
      },
      features: {
        badge: "Why A11STUDIO",
        title: "Built around your photography career",
        description:
          "Tools designed to help photographers showcase their talent, connect with clients and build a career around their passion. Without the unnecessary complexity.",
        items: [
          {
            title: "Showcase your expertise",
            description:
              "Create dedicated portfolios for each photography discipline. Present your strongest work in a professional space that reflects your style and helps clients understand what you do best.",
          },
          {
            title: "Keep every shoot organised",
            description:
              "Organise photographs from sessions, assignments, personal projects or trips into dedicated collections. Keep your work accessible and separate from your curated portfolios.",
          },
          {
            title: "Turn your skills into services",
            description:
              "Present your photography services, explain what's included and optionally display your prices. Give potential clients the information they need to take the next step.",
          },
          {
            title: "Build direct client relationships",
            description:
              "Let potential clients contact you directly through your professional profile. Your relationships, your conversations and your business.",
          },
          {
            title: "Make your photography discoverable",
            description:
              "AI helps generate relevant titles, descriptions, tags and alternative text for your photographs. A11STUDIO handles the technical SEO foundations to help search engines understand your work.",
          },
          {
            title: "Be discoverable where you work",
            description:
              "Add your location to help people understand where you work and make your professional presence more relevant to clients searching for photographers in your area.",
          },
        ],
      },
      guide: {
        badge: "Guide",
        title: "How to create a photography portfolio that attracts clients",
        description:
          "Five practical steps to build a professional presence that reflects your talent and helps turn your photography into opportunities.",
        steps: [
          {
            title: "Define your photography specialties",
            description:
              "Create dedicated portfolios for the types of photography you want to be hired for. A focused portfolio helps potential clients quickly understand your expertise and whether your style matches their needs.",
          },
          {
            title: "Quality over quantity",
            description:
              "Select your strongest photographs rather than publishing everything you've created. A carefully curated selection communicates your style, consistency and attention to detail.",
          },
          {
            title: "Tell a story through your work",
            description:
              "Start with a compelling photograph, create a thoughtful visual rhythm and finish with an image that leaves an impression. Let your portfolio communicate your unique perspective.",
          },
          {
            title: "Give your photographs context",
            description:
              "Use meaningful titles and descriptions to explain the subject, location or story behind your photographs. This helps both potential clients and search engines understand your work.",
          },
          {
            title: "Make the next step effortless",
            description:
              "Complete your professional profile, present your services and add your working location. Share your portfolio through social media, email signatures and wherever potential clients might discover your work.",
          },
        ],
      },
      freePlan: {
        badge: "Pricing",
        title: "Your ambition shouldn't depend on your budget",
        description:
          "Start building your professional photography presence for free. No credit card, no technical knowledge and no website to maintain.",
        portfolios: "Portfolios",
        collections: "Collections",
        services: "Services",
        storage: "Storage",
        aiCredits: "AI credits",
        unlimited: "Unlimited",
        upgradeNote:
          "As your photography career grows, you can upgrade to access additional resources and professional capabilities whenever you need them.",
      },
      faq: {
        badge: "FAQ",
        title: "Frequently asked questions",
        description:
          "Everything you need to know before starting your photography journey with A11STUDIO.",
        items: [
          {
            question: "Is A11STUDIO free for photographers?",
            answer:
              "Yes. You can create your professional profile, publish portfolios, organise your photographs into collections and present your services for free. Paid plans provide additional resources as your professional needs grow.",
          },
          {
            question: "Do I need a website or technical knowledge?",
            answer:
              "Not at all. Your professional presence lives at a11studio.com/your-username. Simply upload your photographs, organise your work and customise your profile. A11STUDIO handles the hosting, presentation and technical infrastructure for you.",
          },
          {
            question: "How is A11STUDIO different from Instagram?",
            answer:
              "A11STUDIO is designed around your professional identity rather than a chronological feed. You can curate dedicated portfolios, present your photography services and let potential clients contact you directly. You don't need to constantly publish content or follow trends to maintain your professional presence. A11STUDIO can also complement your existing social media channels.",
          },
          {
            question:
              "Can A11STUDIO help clients discover my photography on Google?",
            answer:
              "Yes. A11STUDIO handles the technical SEO foundations of your public pages and helps generate relevant metadata for your photographs. While no platform can guarantee search engine rankings or traffic, well-described work, a complete professional profile and relevant location information can support your online discoverability.",
          },
          {
            question: "Which languages is A11STUDIO available in?",
            answer:
              "A11STUDIO is available in English, Spanish and Portuguese.",
          },
        ],
        more: "Find more answers in our <link>full FAQ</link>.",
      },
      cta: {
        title: "Build a life around your photography",
        description:
          "Your photography deserves to be seen, appreciated and valued. Take the next step in your creative career with A11STUDIO. Free to start.",
      },
    },
  },
  faqs: {
    /** Editorial metadata label above the title on the homepage (`QUESTIONS / 006`). */
    label: "Questions",
    title: "Frequently asked questions",
    stillHaveQuestions: "Still have questions? We're here to <link>help</link>",
    viewAll: "Browse all FAQs",
    items: [
      {
        id: "what-is-a11studio",
        question: "What is A11STUDIO?",
        answer:
          "A11STUDIO combines the best parts of a professional portfolio website with the simplicity and engagement of social media. Traditional websites give you complete control over how you present your work, while social media makes publishing effortless. Instead of forcing you to choose, A11STUDIO gives you both — a polished, professional home for your art that's as easy to update as posting a story. Learn more <a href='/about'>about our mission</a>.",
      },
      {
        id: "what-is-a-portfolio",
        question: "What is a portfolio?",
        answer:
          "A portfolio is your highlight reel — a curated showcase of your absolute best work within a discipline or style. For example, a “Wedding Photography” portfolio would feature the strongest shots across every wedding you've ever shot. It's what clients see to judge your skill and decide to hire you.",
      },
      {
        id: "what-is-a-collection",
        question: "What is a collection?",
        answer:
          "A collection is a specific project or event grouped together — for example, “Maria & João Wedding 2024” would hold all the delivered photos from that single shoot. While a <a href='#what-is-a-portfolio'>portfolio</a> is your curated best-of across many projects, a collection is how you organize the work from one job, session, or body of work.",
      },
      {
        id: "portfolio-vs-collection",
        question: "Portfolio vs collection: what's the difference?",
        answer:
          "Think of it as <strong>your best work</strong> versus <strong>one story</strong>.<ul><li><strong>A <a href='#what-is-a-portfolio'>portfolio</a> is a curated selection by specialty</strong>, such as “Wedding Photography” or “Landscape”. It gathers your strongest pieces from many shoots, and it's what a client looks at to decide whether to hire you. You choose its layout (masonry, uniform or columns).</li><li><strong>A <a href='#what-is-a-collection'>collection</a> is one project, shoot or series</strong>, such as “Maria & João Wedding 2024” or “Iceland, winter 2025”. It keeps the work from that single job together, in order.</li></ul>The two work together: you can add a whole collection to a portfolio, so a strong project sits inside your best-of without uploading it twice. A simple rule: if it answers “what do you do?”, make a portfolio; if it answers “what happened on this shoot?”, make a collection.",
      },
      {
        id: "create-account",
        question: "How can I create an account?",
        answer:
          "Getting started takes just a minute. Head to the <a href='/auth/register'>sign-up page</a>, create your free account, and set up your profile. You can build your first portfolio in minutes — no coding, hosting, or web design skills required.",
      },
      {
        id: "wait-list-how-it-works",
        question: "How does the waitlist work?",
        answer:
          "When registration is closed, the waitlist is how you get early access to A11STUDIO. Here is the flow:<ul><li><strong>Join with your email.</strong> Enter your address on the waitlist form. We'll send a confirmation email right away.</li><li><strong>Confirm your email.</strong> Open the message and click the link. Your spot is only reserved after you validate — until then we do not lock a position for you.</li><li><strong>Get your place in line.</strong> Your position is assigned when you confirm, in the order people validate. Confirm early to get your invite sooner.</li><li><strong>Wait for your invite.</strong> When it is your turn, we email a personal registration link. You have <strong>7 days</strong> to create your account before the invite expires; we also send reminders before the deadline.</li><li><strong>Register and redeem.</strong> Use the link to sign up. Your waitlist benefit (free months on our top plan) is ready to redeem after you join.</li></ul><p><strong>Conditions</strong></p><ul><li>Spots are limited. Once we reach capacity, the waitlist closes.</li><li>Email confirmation is required. Unconfirmed emails do not hold a position.</li><li>Everyone who registers from the waitlist gets the same benefit: <strong>3 months free</strong>.</li><li>Each invite is single-use for the email on the list and expires after 7 days if unused.</li><li>If you are already confirmed on the waitlist, submitting the same email again will not create a new entry — check your inbox, or <a href='/support'>contact support</a> if something looks wrong.</li></ul>",
      },
      {
        id: "why-ai",
        question: "What does the AI write for my photos?",
        answer:
          "When you switch on AI metadata at upload (or later, on any photo), it looks at the image and writes <strong>a title, a short description and literal alt text</strong> in English, Spanish and Portuguese, plus a search-friendly file name, up to 8 content tags and its disciplines and styles. You can rewrite the title, description and alt text whenever you like. Each image uses 1 AI credit and each video 3, only when generation succeeds; the free plan includes 20 credits a month. It never writes your bio and never posts anything for you. To give it the best material, <a href='/faqs#position-profile'>complete your profile</a>.",
      },
      {
        id: "what-is-seo",
        question: "What is SEO?",
        answer:
          "SEO (search engine optimization) is what helps your work show up when someone searches Google — or asks an AI assistant like ChatGPT — for an artist like you. It normally takes real technical know-how, but <strong>A11STUDIO handles it for you automatically</strong>, writing optimized titles, descriptions, tags and alt text behind the scenes so the right people find your portfolio. Your part is simply to <a href='#position-profile'>position your profile well</a> — then see <a href='#why-ai'>how our AI does the rest</a>.",
      },
      {
        id: "position-profile",
        question: "How can I position my profile?",
        answer:
          "A11STUDIO already does the hard part for you — <strong>SEO, search-engine indexing, and optimization all run automatically</strong>, and our AI writes the titles, descriptions, tags and alt text behind the scenes. Your only job is to give it rich, real material to work with. The more complete and specific your profile, the more likely the right clients — and AI assistants like ChatGPT or Google's AI Overviews — are to surface your work. Here is how to position yourself well:<ul><li><strong>Complete your profile and location.</strong> Add your name, profession and city — location powers local discovery, so clients searching for an artist near them can find you.</li><li><strong>Keep your profile focused on one discipline — or a few that belong together.</strong> Positioning is as much about what you leave out as what you put in. A profile built around a single craft — or a handful of neighboring ones, like photography and filmmaking — reads as a specialist: clients know exactly what to hire you for, and search engines and AI assistants form a clear, confident picture of what you are known for. Spread yourself across unrelated fields — tattoo artist, filmmaker and drone photographer on the same profile — and that picture blurs: every signal is diluted and you stand out for nothing in particular. If you genuinely work across distant disciplines, lead with the one you most want to be hired for and keep the rest on a separate profile.</li><li><strong>Choose the categories that match your craft.</strong> Pick your disciplines and styles honestly; this is how clients filter results and how search engines understand what you do.</li><li><strong>Upload your strongest work with real titles and descriptions.</strong> Give each piece a clear, specific title and a short description — the AI enriches them, but it needs genuine detail (subject, style, place) to build on.</li><li><strong>Add a banner and clean thumbnails.</strong> They are the first thing visitors — and social share cards — see; a polished visual makes people stay.</li><li><strong>Fill in your services.</strong> List what you offer and the details clients need to hire you — services target high-intent, ready-to-buy searches.</li><li><strong>Write your About page.</strong> Your story and experience build the trust that turns a visitor into a client.</li><li><strong>Organize your portfolios and collections.</strong> Keep your best-of <a href='#what-is-a-portfolio'>portfolios</a> and per-project <a href='#what-is-a-collection'>collections</a> tidy so visitors instantly understand your work.</li></ul>Do these, and A11STUDIO handles everything technical from there — you never have to learn SEO yourself. Still unsure? <a href='/support'>Reach out to us</a>.",
      },
      {
        id: "get-clients",
        question: "How can I get clients?",
        answer:
          "A11STUDIO is built to connect artists with the people who value their work. The best way to attract clients is to <strong>complete your profile, showcase your strongest portfolios, and add clear services</strong> so buyers ready to hire see exactly what you offer. Keep everything organized so visitors instantly understand your work. The platform takes care of discovery — SEO and search indexing — so clients (and AI assistants) looking for your kind of work can find you. Make sure your <a href='#position-profile'>profile is well positioned</a> to get the most reach.",
      },
      {
        id: "upload-videos",
        question: "Can I upload videos?",
        answer:
          "Yes. Alongside JPEG, PNG, WebP and GIF images (up to 25 MB each), you can upload MP4, MOV and MPEG videos up to 1000 MB and 10 minutes long. A11STUDIO makes a short preview clip and lets you pick the cover frame.",
      },
      {
        id: "is-free",
        question: "Is A11STUDIO free?",
        answer:
          "Yes, and you don't need a card to start. The free plan includes <strong>3 portfolios, 3 collections, 3 services, 10 GB of storage and 20 AI credits a month</strong>: enough to publish a complete, professional portfolio. Paid plans start at €6 a month (€5 a month billed yearly), VAT included, and add more room, more AI credits and image compression. You only upgrade if you need more room.",
      },
      {
        id: "vs-social-media-website-builder",
        question:
          "How is A11STUDIO different from social media or a website builder?",
        answer:
          "Social media is a feed: the newest post wins and an algorithm decides who sees it. A website builder gives you templates, but the hosting, layout and SEO are yours to figure out. A11STUDIO sits between the two. You organize your best work into portfolios by specialty and collections per shoot, list the services you offer, and clients contact you from your page. The search-friendly side is done for you. You can keep posting wherever you like and make A11STUDIO the link in your bio.",
      },
      {
        id: "google-visibility",
        question: "Will clients find my photos on Google?",
        answer:
          "Your public pages are built to be found: each has its own title, description and structured data, and once your profile is complete your pages are listed in our sitemap for search engines. With AI metadata on, every photo also gets a descriptive title and alt text. Nobody can honestly guarantee a ranking, but a complete profile with your city, a clear specialty and well-described work gives you the best chance. Here is <a href='/faqs#position-profile'>how to position your profile</a>.",
      },
      {
        id: "ownership",
        question: "Who owns the photos I upload?",
        answer:
          "You do. You keep full ownership of everything you upload. We only get the limited licence needed to show your work on A11STUDIO, and it ends when you delete the work or your account. Deleting your account has a 15-day grace period, so you can change your mind. The details are in our <a href='/legal/terms'>terms</a>.",
      },
    ],
    page: {
      metadata: {
        title: "FAQ — A11STUDIO",
        description:
          "Answers to common questions about A11STUDIO — what it is, portfolios, creating an account, the waitlist, AI, positioning your profile, and pricing.",
      },
      hero: {
        label: "FAQ",
        title: "Frequently asked questions",
        lead: "Everything you need to know about A11STUDIO — what it is, how to get started, the waitlist, and how it helps the right people discover your work.",
      },
      navLabel: "On this page",
    },
  },
  about: {
    metadata: {
      title: "About A11STUDIO — Helping Artists Make a Living from Their Art",
      description:
        "Discover why A11STUDIO exists. We're building a platform exclusively for artists to showcase their work, attract clients and build sustainable creative careers.",
    },
    hero: {
      label: "About",
      title: "Your art deserves more than just a space",
      lead: "A11STUDIO is built exclusively for artists. Our mission is to help you showcase your work, reach new clients and make a living from your art. You focus on creating, and we take care of the rest.",
    },
    what: {
      title: "What is A11STUDIO?",
      paragraphs: [
        "A11STUDIO is a platform built exclusively for artists to showcase their work, attract clients and grow their creative careers. Create professional portfolios, organise your artwork, present your services and build an online presence that reflects who you are as an artist.",
        "We take care of everything behind the scenes, from hosting and presentation to search engine optimisation and repetitive tasks. No technical knowledge, no website to maintain, no unnecessary complexity. You focus on creating, and we take care of the rest.",
      ],
    },
    problem: {
      title: "Being an artist should be about creating art",
      socialLabel: "To gain visibility, artists are often expected to",
      socialItems: [
        "Constantly publish content to remain relevant",
        "Adapt their creativity to trends and algorithms",
        "Compete for attention in overcrowded feeds",
        "Become marketers, content creators and influencers",
        "Measure their artistic value through likes and followers",
      ],
      websiteLabel:
        "To establish a professional presence, artists also need to",
      websiteItems: [
        "Learn how to build and manage a website",
        "Understand hosting, domains and technical infrastructure",
        "Learn how to position their work on search engines",
        "Manage multiple tools and platforms",
        "Spend valuable creative time on administrative tasks",
      ],
      closing:
        "<strong>Making a living from art shouldn't mean becoming less of an artist.</strong> We believe creativity deserves opportunity without unnecessary complexity. That's why A11STUDIO exists.",
    },
    mission: {
      title: "Our mission",
      statement:
        "Make a living from art an achievable reality for every artist.",
      body: "We believe artists should have the opportunity to turn their passion into a sustainable career. Every tool we build and every decision we make is driven by that purpose. You focus on creating, and we take care of the rest.",
    },
    why: {
      title: "Why artists choose A11STUDIO",
      items: [
        {
          title: "Built exclusively for artists",
          description:
            "Every feature is designed around your creative and professional needs.",
        },
        {
          title: "Turn creativity into opportunity",
          description:
            "Showcase your talent, strengthen your professional presence and make it easier for potential clients to discover your work.",
        },
        {
          title: "Your art comes first",
          description:
            "Present your work in a space designed to complement your artistic identity, not compete with it.",
        },
        {
          title: "More time to create",
          description:
            "We handle the technical complexity and simplify repetitive tasks so you can focus on your passion.",
        },
        {
          title: "Accessible to everyone",
          description:
            "Whether you're just starting or already an established artist, you can get started for free.",
        },
        {
          title: "Grow on your own terms",
          description:
            "Build your creative career without the pressure of constantly producing content or chasing social media trends.",
        },
      ],
    },
    values: {
      title: "Our values",
      items: [
        {
          title: "Art comes first",
          description:
            "The artwork is always the protagonist. The interface frames it and never competes with it.",
        },
        {
          title: "Creative independence",
          description:
            "You shouldn't have to give up your artistic identity to get attention.",
        },
        {
          title: "Technology should disappear",
          description: "Powerful tools should feel effortless.",
        },
        {
          title: "Simplicity with purpose",
          description: "Every feature has to earn its place.",
        },
        {
          title: "Respect for artists",
          description:
            "Your work, your time and your trust deserve care. You keep the ownership of what you upload.",
        },
        {
          title: "Honesty",
          description:
            "We say what the platform does today, and we don't make promises it can't keep.",
        },
        {
          title: "Long-term thinking",
          description:
            "Lasting value for artists matters more than short-term engagement.",
        },
      ],
    },
    who: {
      title: "Who it's for",
      intro: "A11STUDIO is for artists who:",
      items: [
        "Dream of making a living from their art",
        "Want to turn their creativity into professional opportunities",
        "Believe their work deserves to be seen, appreciated and valued",
        "Want to reach clients without compromising their artistic identity",
        "Prefer spending their time creating rather than managing technology",
        "Value authenticity and creative independence",
      ],
      closing:
        "Whatever your discipline, wherever you are in your creative journey, A11STUDIO is built for you.",
    },
    vision: {
      title: "Where we're going",
      paragraphs: [
        "We envision a world where more artists can make a living from their passion. A11STUDIO is becoming a complete creative ecosystem designed to support artists at every stage of their professional journey.",
        "Our ambition is to create new ways for artists to gain recognition, connect with clients and generate income through their work.",
      ],
      items: [
        "Meaningful connections between artists and clients",
        "Creative storytelling and artistic expression",
        "New opportunities for discovery and recognition",
        "Art competitions, exhibitions and monetary awards",
        "A marketplace where artists can sell their work",
        "Tools to help artists build sustainable creative businesses",
      ],
      note: "This is our vision for the future, not a list of promises. Every new feature must serve our mission: helping artists make a living from their art.",
    },
    philosophy: {
      title: "How we decide",
      question: "Does this help artists make a living from their art?",
      answer:
        "If it does, it belongs. If not, it doesn't. A11STUDIO exists to serve artists. Artists don't exist to serve A11STUDIO.",
    },
    creator: {
      title: "About the creator",
      paragraphs: [
        "Hi, I'm Thiago. I'm a software engineer, but before anything else I'm a photographer and filmmaker.",
        "I spent years growing a photography channel on YouTube. Over time I felt I was making work for algorithms instead of for myself, and the burnout pushed me away from art entirely, and toward programming, where I found a new way to build things that help people.",
        "The idea of a platform for artists stayed with me. In the summer of 2025 I started A11STUDIO, bringing photography, filmmaking, design and code into one product.",
        "It's the platform I wish had existed when I was trying to share my own work.",
      ],
    },
    cta: {
      title: "Your passion. Your future.",
      description:
        "Take the first step towards making a living from your art. You focus on creating, and we take care of the rest.",
      button: "Get started for free",
    },
  },
  language: "Language",
  slugPreview: {
    label: "Your link will be:",
    placeholder: "your-title",
  },
  formPrivacyNotice: {
    report:
      "We use these details only to handle your report and, if you leave an email, to tell you the outcome. More in our <privacy>Privacy Policy</privacy>.",
    register:
      "We use your details to create and run your account and portfolio. Your rights and how we handle your data: <privacy>Privacy Policy</privacy>.",
    acceptTerms:
      "I accept the <terms>Terms of Service</terms> and confirm I am at least 16 years old.",
    signUpAgreement:
      "By signing up, you confirm you're 16+, accept our <terms>Terms of Service</terms> and have read our <privacy>Privacy Policy</privacy>.",
    signInAgreement:
      "By continuing, you confirm you're 16+, accept our <terms>Terms of Service</terms> and have read our <privacy>Privacy Policy</privacy>.",
    acceptTermsRequired:
      "Please accept the Terms of Service to create your account.",
    waitList:
      "We only use your email to manage your waitlist spot and send you your invite. More in our <privacy>Privacy Policy</privacy>.",
    support:
      "We use these details only to answer your request. More in our <privacy>Privacy Policy</privacy>.",
    artistContact:
      "Your name, email and message are sent to this artist so they can reply to you. More in our <privacy>Privacy Policy</privacy>.",
  },
  turnstile: {
    label: "Security check",
    pending: "Running a quick security check…",
    failed: "Verification failed, please try again.",
    unavailable:
      "We couldn't verify you right now. Please try again in a moment.",
    loadError:
      "The security check couldn't load. Turn off content blockers or try another browser, then reload the page.",
  },
  report: {
    metadata: {
      title: "Report content — A11STUDIO",
      description:
        "Report content on A11STUDIO that you believe is illegal or breaks our Terms of Service. We review every notice and tell you the outcome.",
    },
    label: "Report content",
    title: "Report content",
    description:
      "If you believe something published on A11STUDIO is illegal or breaks our Terms of Service, tell us here. We review every notice, act on it when it is justified, and email you our decision if you leave an address.",
    emergency:
      "If someone is in immediate danger, contact your local emergency services first.",
    form: {
      urlLabel: "Link to the content",
      reasonLabel: "What is wrong with it?",
      reasonPlaceholder: "Choose a reason",
      reasons: {
        ILLEGAL_CONTENT: "Illegal content",
        CHILD_SAFETY: "Child sexual abuse or exploitation",
        INTELLECTUAL_PROPERTY: "Copyright or trademark infringement",
        HATE_OR_VIOLENCE: "Hate speech, threats or violence",
        PRIVACY: "Personal data or privacy violation",
        FRAUD_OR_SCAM: "Fraud or scam",
        OTHER: "Something else",
      },
      explanationLabel: "Why is it illegal or against the rules?",
      explanationPlaceholder:
        "Explain what the problem is and, if you can, which law or right it breaks.",
      nameLabel: "Your name (optional)",
      emailLabel: "Your email (optional)",
      emailInfo:
        "Only used to confirm we received your report and tell you our decision.",
      goodFaith:
        "I confirm that the information in this report is accurate and complete to the best of my knowledge, and that I am reporting in good faith.",
      submit: "Send report",
      success: {
        title: "Thank you. We received your report.",
        body: "Your reference is #{id}. We will review it and, if you left an email, let you know our decision.",
      },
      errors: {
        url: "Paste the full link to the page, starting with https://.",
        reason: "Choose a reason.",
        explanation: "Explain the problem in at least 20 characters.",
        goodFaith:
          "Please confirm the report is accurate and made in good faith.",
        notOurSite: "The link must point to a page on A11STUDIO.",
        tooMany:
          "Too many reports in a short time. Wait a minute and try again.",
      },
    },
  },
  cookieConsent: {
    title: "Cookies",
    lead: "Help us make A11STUDIO better.",
    body: "With your OK, we use third-party analytics cookies (Google Analytics) to count visits in aggregate and see what works. No ads, nothing sold, and you can change your mind anytime.",
    learnMore: "Cookie policy",
    accept: "Accept",
    reject: "Decline",
  },
  error: {
    title: "Something went wrong",
    description:
      "We hit an unexpected error. Please try again, or head back home.",
    tryAgain: "Try again",
    backToHome: "Back to home",
    rateLimitedTitle: "Slow down a little",
    rateLimitedDescription:
      "Too many requests in a short time. Wait a minute and try again.",
  },
  notFoundPage: {
    metaTitle: "Page not found",
    eyebrow: "Error 404",
    heading: "This page doesn't exist",
    body: "The link may be broken, or the page may have moved. Here are a few places to pick up from.",
    home: "Back to home",
    nextSteps: "Or continue to",
    forPhotographers: "For photographers",
    forPhotographersBody:
      "How A11STUDIO turns your work into a portfolio clients can find.",
    support: "Support",
    supportBody: "Tell us what you were looking for and we'll help.",
  },
  siteHeader: {
    openNavigation: "Open navigation",
    closeNavigation: "Close navigation",
    navigation: "Navigation",
  },
  waitListDialog: {
    title: "Registration is now closed",
    description:
      "Join the waitlist and become one of the first to get into A11STUDIO.",
  },
  footer: {
    tagline: "Where art comes first.",
    cta: {
      getStarted: "Get Started",
    },
    legal: {
      heading: "Legal",
      report: "Report content",
      notice: "Legal Notice",
      privacy: "Privacy Policy",
      terms: "Terms of Service",
      cookies: "Cookie Policy",
      cookieSettings: "Cookie settings",
    },
    discover: {
      heading: "Discover",
      artists: "Browse artists",
      portfolios: "Browse portfolios",
      forPhotographers: "For photographers",
      journals: "Journal",
    },
    contact: {
      heading: "Contact",
      about: "About",
      faqs: "FAQs",
      support: "Support",
    },
    home: "A11STUDIO home",
    social: {
      youtube: "A11STUDIO on YouTube",
      pinterest: "A11STUDIO on Pinterest",
      heading: "Social",
      instagram: "A11STUDIO on Instagram",
      linkedin: "A11STUDIO on LinkedIn",
    },
    copyright: "© {year} A11STUDIO. All rights reserved.",
  },
  search: {
    pagination: {
      previous: "Previous",
      next: "Next",
      previousAria: "Go to the previous page of results",
      nextAria: "Go to the next page of results",
    },
    segments: {
      artists: "Artists",
      portfolios: "Portfolios",
      ariaLabel: "Search type",
    },
    headerArtistSearch: {
      placeholder: "Search artists…",
      ariaLabel: "Search artists",
      registrationClosedToast:
        "Artist search is unavailable while registration is closed. Join the waitlist to get early access.",
    },
    page: {
      titleArtists:
        "Find Photographers — Browse by Specialty & Location | A11STUDIO",
      descriptionArtists:
        "Find and contact photographers by specialty, style and location. Browse real portfolios on A11STUDIO and reach the photographer directly.",
      titlePortfolios:
        "Photography Portfolios — Wedding, Portrait & More | A11STUDIO",
      descriptionPortfolios:
        "Browse curated photography portfolios on A11STUDIO and find the photographer whose work fits your project.",
      headingArtists: "Discover artists",
      headingPortfolios: "Explore portfolios",
      introArtists:
        "Photographers and other creatives — browse by specialty, style and location, and contact them directly.",
      introPortfolios:
        "Curated bodies of work from artists on A11STUDIO — each portfolio gathers an artist's best work in one discipline or style.",
      description:
        "Browse artists on A11STUDIO. Discover portfolios, services, and creative professionals.",
      title: "Artists — A11STUDIO",
      errorHeading: "We couldn't load {segment}",
      errorMessage:
        "Something went wrong while searching. Please try again in a moment.",
      searchingFor: "Searching for {segment}",
      results: {
        foundArtists:
          "{count, number} {count, plural, one {artist} other {artists}} found{suffix}",
        foundPortfolios:
          "{count, number} {count, plural, one {portfolio} other {portfolios}} found{suffix}",
        forQuery: ' for "{query}"',
      },
      empty: {
        heading: "No {segment} found{suffix}",
        output:
          "Your filters didn't match any {segment}. Try broadening your search{end}",
        lookNear: " or look for {segment} near you.",
      },
    },
    filters: {
      activeFilters: "Active filters",
      clearAll: "Clear all",
      searchAria: "Search {segment}",
      searchPlaceholder: "Search {segment} by name, style, category…",
      searchButton: "Search",
      removeFilter: "Remove filter {label}",
      categoryFallback: "Category #{id}",
      badge: {
        search: "Search: {value}",
        geoLocation: "My location",
        country: "Country: {value}",
        state: "State: {value}",
        city: "City: {value}",
      },
    },
    nearMe: {
      gettingLocation: "Getting location…",
      nearMe: "Near me · {radius} km",
      searchClose: "Search close to me",
      locationDenied: "Enable location in browser settings and try again.",
      locationUnavailable: "Couldn't get your location. Please try again.",
    },
    primaryFilters: {
      categories: "Categories",
      location: "Location",
      categoriesAndLocation: "Categories & location",
      ariaLabel: "Categories and location filters",
      useMyLocation: "Use my location",
    },
    locationFilter: {
      ariaLabel: "Location filters",
      country: "Country",
      state: "State / region",
      city: "City",
    },
    combobox: {
      placeholder: "Search…",
      groupLabel: "Categories",
      selectedLabel: "Selected categories",
      remove: "Remove {label}",
      maxReached: "Limit reached — remove one to add another.",
      typeFilterLabel: "Filter by type",
      types: {
        DISCIPLINE: "Disciplines",
        ART_STYLE: "Art styles",
        TECHNIQUE: "Techniques",
        TAGS: "Tags",
        JOURNAL: "Journal",
      },
      empty: {
        pending: "",
        noMatches: "No matches.",
        noItems: "—",
        searchingCategories: "Type to search categories.",
      },
    },
    artistCard: {
      openProfile: "Open profile: {name}, @{username}",
      specialtiesTitle: "Specialties",
      locationDetailsTitle: "Location details on profile",
      noLocationTitle: "No location listed",
      viewAction: "View",
    },
  },
  support: {
    metadata: {
      title: "Support — A11STUDIO",
      description:
        "Contact A11STUDIO support for help with your account, billing, plans or any technical issue. Tell us what's happening and our team will get back to you by email.",
    },
    contactLabel: "Contact Support",
    title: "Need help? Send us a message.",
    description:
      "Share your issue and choose the best subject so we can route your request faster. Our team will reply to the email you provide.",
    formContainer: {
      nameLabel: "Name",
      namePlaceholder: "Your name",
      emailLabel: "Email",
      emailPlaceholder: "your@email.com",
      subjectLabel: "Subject",
      messageLabel: "Message",
      messagePlaceholder: "Tell us how we can help...",
      submitButton: "Send to support",
      successToast: "Your message was sent to support.",
    },
    unavailable: {
      heading: "Support is temporarily unavailable",
      description:
        "We couldn't load the support form right now. Please try again shortly.",
    },
    subjects: [
      { value: "General question", label: "General question" },
      { value: "Technical issue", label: "Technical issue" },
      { value: "Billing and plans", label: "Billing and plans" },
      { value: "Account access", label: "Account access" },
      { value: "Feature request", label: "Feature request" },
      { value: "Partnership", label: "Partnership" },
    ],
  },
  waitListValidate: {
    metadata: {
      title: "Validate Email — A11STUDIO",
      description: "Validate your email address to confirm your waitlist spot.",
    },
    page: {
      label: "Waitlist",
      title: "Email confirmed.",
      description:
        "Your spot on the waitlist is reserved. There’s nothing else to do — we’ll email you as soon as it’s your turn.",
      showcase: {
        title: "Get inspired:",
        cta: "See an artist page",
      },
      benefit: {
        label: "You got:",
        tiers: {
          VIP: "Founding member",
          EARLY_USER: "Early access member",
          FOUNDER: "Founder",
        },
        line: "{months} months free",
      },
    },
  },
  subscriptionCallback: {
    success: {
      title: "Activation complete.",
      subtitle: "Your subscription is now active.",
    },
    failed: {
      title: "Activation incomplete.",
      subtitle:
        "We were unable to activate your subscription. Please try again.",
    },
    tryAgain: "Try again",
    continue: "Continue",
    skipForNow: "Skip for now",
    cancel: "Cancel",
  },
  reviewPromptDialog: {
    title: "Your opinion matters",
    description:
      "Your opinion is very important to keep improving A11STUDIO for artists. Please give us your honest feedback.",
    writeReview: "Write a review",
    askLater: "Ask me later",
    dontAskAgain: "Don't ask again",
  },
  reviewFormDialog: {
    title: "Leave a review",
    description: "Tell other artists and visitors how A11STUDIO works for you.",
    rateLabel: "Your rating",
    starLabel: "{count} stars",
    reviewLabel: "Your review",
    placeholder: "What do you like, and what should we improve?",
    submit: "Send review",
    cancel: "Cancel",
    thanksTitle: "Thank you!",
    thanksMessage:
      "Your opinion matters a lot to us. It helps us keep improving A11STUDIO for artists like you.",
    close: "Close",
    minLengthHint: "At least {count} characters so we can publish it.",
  },
  benefitSubscriptionDialog: {
    trigger: "Redeem benefit",
    title: "Redeem Your Benefit",
    description:
      "As a <name>{label}</name>, enjoy <free>{months, plural, one {# month free} other {# months free}}</free> on the {planName} plan.",
    noPayment:
      "No payment details required. Your <access>{months, plural, one {#-month free access} other {#-month free access}}</access> activates instantly.",
    plan: "Plan",
    billingCycle: "Billing cycle",
    freePeriod: "Free period",
    freeMonths: "{months, plural, one {# month} other {# months}}",
    subscribe: "Subscribe",
    activatingTitle: "Activating your benefit",
    activatingSubtitle: "Setting up your subscription…",
    errorTitle: "Something went wrong",
    billingTypes: {
      MONTHLY: "Monthly",
      QUARTERLY: "Quarterly",
      YEARLY: "Yearly",
      LIFETIME: "Lifetime",
    },
    benefitTypes: {
      EARLY_USER: "Early User",
      VIP: "VIP",
      FOUNDER: "Founder",
    },
  },
  legal: {
    // ISO dates — formatted per locale at render time so /es and /pt don't show "March 16, 2026".
    lastUpdated: "Last updated — {date}",
    notice: {
      metadata: {
        title: "Legal Notice — A11STUDIO",
        description:
          "Who runs A11STUDIO: owner identification, contact details and the legal information required by Spanish law (LSSI-CE).",
      },
      updatedAt: "2026-10-14",
      heading: "Legal Notice",
      intro:
        "In compliance with article 10 of Spanish Law 34/2002 on Information Society Services and Electronic Commerce (LSSI-CE), here is the information about who runs this website.",
      owner: {
        title: "1. Owner of the website",
        body: "The website a11studio.com and the A11STUDIO platform are run by:",
        name: "<strong>Owner:</strong> {value}",
        taxId: "<strong>Tax ID (NIF/CIF):</strong> {value}",
        address: "<strong>Address:</strong> {value}",
        email: "<strong>Email:</strong> <email/>",
        registry: "<strong>Registry details:</strong> {value}",
      },
      purpose: {
        title: "2. Purpose",
        body: "A11STUDIO is an online platform where artists create and publish portfolios, and where visitors can discover their work and contact them.",
      },
      conditions: {
        title: "3. Conditions of use",
        body: "Using the website implies accepting this notice. Creating an account and using the platform are governed by our <doc>Terms of Service</doc>.",
      },
      ip: {
        title: "4. Intellectual property",
        body: "The design, code, brand and texts of the website belong to its owner. The works published by artists belong to their authors and may not be reproduced without their permission.",
      },
      privacy: {
        title: "5. Data protection",
        body: "How we handle personal data, and how to exercise your rights, is explained in our <doc>Privacy Policy</doc>.",
      },
      law: {
        title: "6. Applicable law",
        body: "This notice is governed by Spanish law. If you are a consumer, you keep the protection of the mandatory laws of your country of residence and may bring a claim before the courts of your place of residence.",
      },
      contact: {
        title: "7. Points of contact (Digital Services Act)",
        body: "Single point of contact for users and for Member State authorities, the European Commission and the European Board for Digital Services (DSA arts. 11 and 12): <email/>. We answer in English, Spanish and Portuguese. To report content you believe is illegal, use our <doc>report form</doc>.",
      },
    },
    terms: {
      metadata: {
        title: "Terms of Service — A11STUDIO",
        description:
          "The terms and conditions for using the A11STUDIO portfolio platform — accounts, subscription plans, content ownership, acceptable use and moderation.",
      },
      updatedAt: "2026-11-26",
      heading: "Terms of Service",
      intro:
        "These terms govern your use of the A11STUDIO platform. By creating an account or using our services, you agree to be bound by these terms.",
      acceptance: {
        title: "1. Acceptance of Terms",
        body: 'By accessing or using A11STUDIO ("the Platform"), you agree to these Terms of Service. If you do not agree, you must not use the Platform. If we make material changes, we will tell you by email or in the app at least 30 days before they apply. If you do not agree with them, you can close your account before that date.',
      },
      account: {
        title: "2. Account Registration",
        body: "To use the Platform, you must create an account by providing a valid email address, a unique username, and a password. You are responsible for maintaining the confidentiality of your credentials.",
        verified: "Your email must be verified before full access is granted.",
        twoFa:
          "Two-factor authentication (2FA) may be required during sign-in for additional security.",
        username:
          "Username changes are limited. Excessive resets may be restricted.",
        age: "You must be at least 16 years old to create an account.",
      },
      plans: {
        title: "3. Subscription Plans",
        body: "A11STUDIO offers free and paid subscription plans. Each plan defines limits on storage, media uploads, portfolios, collections, services, and AI credits.",
        billing:
          "Paid plans are billed through <strong>Stripe</strong> on a recurring basis (monthly or annual).",
        autoRenew:
          "Subscriptions auto-renew unless cancelled before the next billing date.",
        manage:
          "You may manage or cancel your subscription from your account settings at any time.",
        promos:
          "Promotional offers and discounts may apply to specific plan prices and are subject to their own terms.",
        withdrawal:
          "<strong>Right of withdrawal (EU consumers)</strong> — you can withdraw from a paid subscription within 14 days of purchase without giving a reason, by writing to <email/>. We refund what you paid, minus the proportional part of the service you already used, within 14 days.",
      },
      ownership: {
        title: "4. Content Ownership",
        body1:
          "You retain full ownership of any content you upload to the Platform, including images, media files, portfolio descriptions, and profile information. By uploading content, you grant A11STUDIO a limited, non-exclusive, worldwide license to display, distribute, and technically process your content solely for the purpose of operating the Platform and providing the service.",
        body2:
          "This license terminates when you delete your content or your account. Cached or archived copies may persist briefly after deletion due to technical requirements.",
      },
      acceptableUse: {
        title: "5. Acceptable Use",
        body: "You agree not to upload, publish, or transmit content that:",
        law: "Violates any applicable law or regulation",
        ip: "Infringes on intellectual property rights of others",
        harmful:
          "Contains illegal, harmful, threatening, or discriminatory material",
        fraud: "Is fraudulent, deceptive, or misleading",
        malware: "Contains malware, viruses, or harmful code",
        body2:
          "All uploaded media is subject to <strong>automated content moderation</strong>. Content that violates our policies may be blocked automatically. You are solely responsible for any content you upload to the Platform — A11STUDIO assumes no liability for harmful, illegal, or otherwise prohibited material uploaded by users.",
      },
      moderation: {
        title: "6. Moderation & Account Strikes",
        body: "A11STUDIO enforces a strike-based moderation system to maintain platform integrity:",
        strikes:
          "Policy violations result in <strong>account strikes</strong>. Accumulating strikes may lead to temporary suspension or permanent ban.",
        temporary:
          "Temporary bans have a defined start and end date. During a ban, your account and public profile are inaccessible.",
        permanent:
          "Permanent bans are issued for severe or repeated violations. A reason will be provided.",
      },
      illegal: {
        title: "7. Illegal Content & Law Enforcement",
        body1:
          "A11STUDIO has a <strong>zero-tolerance policy</strong> toward illegal content, including but not limited to child sexual abuse material (CSAM), content depicting the exploitation or abuse of minors, and any other material that constitutes a criminal offense under applicable law.",
        body2:
          "If such content is detected — whether through automated moderation or manual review — we reserve the right to immediately and permanently terminate the offending account, preserve relevant evidence, and <strong>report the incident to the appropriate law enforcement authorities</strong>, including but not limited to local police, national agencies, and international organizations such as NCMEC or Interpol.",
        body3:
          "The uploading user bears full legal responsibility for any illegal content they introduce to the Platform.",
      },
      limits: {
        title: "8. Service Limitations",
        body: "Each subscription plan has defined limits:",
        storage:
          "<strong>Storage</strong> — maximum total media size and daily upload limits",
        content:
          "<strong>Content</strong> — maximum number of portfolios, collections and services",
        aiCredits:
          "<strong>AI credits</strong> — limited credits per billing cycle for AI-assisted features (SEO generation, content suggestions), which reset periodically",
        compression:
          "<strong>Media compression</strong> — availability depends on your plan tier",
        body2:
          "Exceeding these limits may restrict certain features until you upgrade your plan or the next billing cycle begins.",
      },
      ip: {
        title: "9. Intellectual Property",
        body1:
          "The A11STUDIO platform — including its design, code, brand, and features — is the intellectual property of A11STUDIO. You may not copy, modify, distribute, or reverse-engineer any part of the Platform.",
        body2:
          "User-generated content remains the property of its creator as described in Section 4.",
      },
      termination: {
        title: "10. Termination",
        body1:
          "You may delete your account at any time from your account settings. Your profile is hidden immediately, and 15 days later your account, personal data, media and content are permanently deleted as described in our <doc>Privacy Policy</doc>. Until then you can sign in and reopen it; we email you 2 days before the deletion. You can also deactivate your account instead, which hides it from everyone without deleting anything, and reactivate it whenever you like.",
        body2:
          "We reserve the right to suspend or terminate accounts that violate these terms, abuse the platform, or engage in fraudulent activity.",
      },
      warranties: {
        title: "11. Disclaimer of Warranties",
        body: 'We work to keep the Platform available and working well, but we do not guarantee an uninterrupted or error-free service. To the extent permitted by law, the Platform is provided "as is". Nothing in these terms limits your statutory rights as a consumer, including the legal guarantee that the service conforms to what was agreed.',
      },
      liability: {
        title: "12. Limitation of Liability",
        body: "To the extent permitted by law, A11STUDIO is not liable for indirect or consequential damages arising from your use of the Platform, such as lost revenue or profits. This does not limit our liability for intent or gross negligence, for death or personal injury, or any liability that cannot be limited by law, and it does not affect your mandatory rights as a consumer.",
      },
      law: {
        title: "13. Governing Law",
        body: "These terms are governed by Spanish law. If you are a consumer, you also keep the protection of the mandatory laws of your country of residence, and you can bring a claim before the courts of your place of residence. You can also contact your local consumer protection authority.",
      },
      contact: {
        title: "14. Contact",
        body: "For questions about these terms, contact us at <email/>.",
      },
    },
    privacy: {
      metadata: {
        title: "Privacy Policy — A11STUDIO",
        description:
          "How A11STUDIO collects, uses, stores and protects your personal data — what we collect, who we share it with, how long we keep it, and the rights you have.",
      },
      updatedAt: "2026-11-26",
      heading: "Privacy Policy",
      intro:
        "This policy describes how A11STUDIO collects, uses, stores, and protects your information when you use our platform. We are committed to transparency and to safeguarding your data.",
      controller: {
        title: "1. Data Controller",
        body: 'A11STUDIO ("we", "us", "our") is the data controller responsible for your personal data. Our full identification and address are in the <notice>Legal Notice</notice>. For any privacy-related inquiries, contact us at <email/>.',
      },
      collect: {
        title: "2. Information We Collect",
        body: "We collect different categories of information depending on how you use the platform:",
        account:
          "<strong>Account information</strong> — basic profile details you provide when registering and setting up your account, such as your name, email, and any optional profile content you choose to add",
        location:
          "<strong>Location data</strong> — if you choose to add an address to your profile, we store the information necessary to display your location publicly",
        content:
          "<strong>Content you create</strong> — media files, portfolios, collections, services, and any associated descriptions or metadata you provide through the platform",
        messages:
          "<strong>Messages</strong> — when visitors contact an artist through the platform, we collect the information included in the contact form",
        security:
          "<strong>Security data</strong> — technical information related to sign-in activity and device identification, used to protect your account",
      },
      payments: {
        title: "3. Payment Data",
        body: "Subscription payments are processed entirely by third-party providers. We store only the references necessary to manage your subscription and billing history. We do <strong>not</strong> store credit card numbers, bank account details, or other raw payment credentials — these are handled by the payment processor under their own privacy policies.",
      },
      ai: {
        title: "4. AI Processing",
        body: "A11STUDIO uses artificial intelligence to power features such as content suggestions and automated content moderation. We track usage to manage your AI credit allocation. AI processing is performed by third-party providers, and only the minimum data necessary is sent for processing.",
        automated:
          "Every upload is checked automatically before it is published. Content flagged as breaking our policies is blocked and can add a strike to your account, and repeated strikes lead to a temporary or permanent ban. You can ask a person to review any of these decisions by writing to <email/>.",
      },
      usage: {
        title: "5. How We Use Your Data",
        operating: "Providing and operating the portfolio platform",
        auth: "Authenticating your identity and securing your account",
        billing: "Processing subscription payments and managing billing",
        aiFeatures: "Delivering AI-assisted features",
        moderation: "Enforcing content policies through automated moderation",
        emails: "Sending transactional emails and notifications",
        publicProfile: "Displaying your public artist profile and content",
        contactForm:
          "Delivering contact form messages between visitors and artists",
        analytics:
          "Measuring how the platform is used through aggregated statistics (only with your consent)",
        bases:
          "<strong>Legal bases:</strong> we process your account, portfolio, billing and contact data to perform our contract with you (GDPR art. 6.1.b); invoices to comply with tax law (art. 6.1.c); security logs, fraud prevention, automated moderation and service emails on our legitimate interest in a safe, working platform (art. 6.1.f); and analytics only with your consent (art. 6.1.a).",
      },
      sharing: {
        title: "6. Data Sharing",
        body: "We do not sell your personal data. We share data only with the following third-party services as necessary to operate the platform:",
        payments:
          "<strong>Stripe</strong> — for payment processing and subscription management",
        ai: "<strong>OpenAI</strong> — for content generation and media moderation",
        email:
          "<strong>Resend</strong> — for transactional emails (verification, password recovery, notifications)",
        hosting:
          "<strong>Cloud hosting and storage providers</strong> — to run the platform and store your files",
        transfers:
          "Some of these providers (OpenAI, Resend, Google) are based in the United States. Those transfers rely on the EU–US Data Privacy Framework or on the European Commission's Standard Contractual Clauses.",
        analytics:
          "<strong>Google Analytics (Google Ireland Limited)</strong> — for aggregated usage statistics, only if you accept analytics cookies. The legal basis is your consent, which you can withdraw at any time from “Cookie settings” in the footer",
      },
      retention: {
        title: "7. Data Retention",
        body: "We retain your personal data for as long as your account is active. Security logs are kept for up to 30 days, and invoices and payment records for the periods required by tax and commercial law (up to 6 years). Contact-form messages are kept until the recipient deletes them or their account is deleted, and content reports for as long as needed to handle them and defend any related claim. When you delete your account, it is hidden immediately and permanently deleted 15 days later (the grace period lets you change your mind), together with your media and associated content, except payment records we must keep by law. A deactivated account keeps its data, hidden from the public, until you reactivate or delete it.",
      },
      rights: {
        title: "8. Your Rights",
        body: "You have the following rights regarding your personal data:",
        access:
          "<strong>Access</strong> — request a copy of the data we hold about you",
        rectification:
          "<strong>Rectification</strong> — correct inaccurate or incomplete data",
        erasure:
          "<strong>Erasure</strong> — request deletion of your personal data",
        portability:
          "<strong>Data portability</strong> — receive your data in a structured, machine-readable format",
        restriction:
          "<strong>Restriction</strong> — request that we limit processing of your data",
        objection:
          "<strong>Objection</strong> — object to processing based on legitimate interests",
        withdraw:
          "<strong>Withdraw consent</strong> — where we rely on your consent (analytics cookies), you can withdraw it at any time",
        body2:
          "To exercise any of these rights, contact us at <email/>. We answer within one month. You can also delete your account yourself in Settings.",
        complaint:
          "If you think we have not handled your data properly, you can file a complaint with the Spanish Data Protection Agency (AEPD, www.aepd.es) or the authority of your country.",
      },
      security: {
        title: "9. Security",
        body: "We implement industry-standard security measures to protect your data, including encryption, secure authentication, and access controls. While no system is completely immune to breaches, we take reasonable steps to safeguard your information.",
      },
      cookies: {
        title: "10. Cookies",
        body: "We use cookies for essential platform functionality and, only if you accept them, for analytics. For full details, see our <doc>Cookie Policy</doc>.",
      },
      changes: {
        title: "11. Changes to This Policy",
        body: "We may update this policy from time to time. Changes are posted on this page with an updated revision date, and we will tell you about material changes by email or in the app before they apply.",
      },
      contact: {
        title: "12. Contact",
        body: "For questions or concerns about this privacy policy or your personal data, contact us at <email/>.",
      },
    },
    cookies: {
      metadata: {
        title: "Cookie Policy — A11STUDIO",
        description:
          "How A11STUDIO uses cookies and similar technologies. Essential first-party cookies, plus optional analytics cookies that are only set if you accept them — no advertising cookies.",
      },
      updatedAt: "2026-11-26",
      heading: "Cookie Policy",
      intro:
        "This policy explains what cookies the A11STUDIO platform uses, why we use them, and how they affect your experience. We use cookies that are necessary for the platform to function, and analytics cookies only if you give your consent.",
      what: {
        title: "1. What Are Cookies",
        body: "Cookies are small text files stored on your device by your web browser. They allow the platform to remember your session, preferences, and security state between page visits. Our essential cookies are <strong>first-party, HTTP-only cookies</strong>. We do not use advertising cookies, and we set analytics cookies only after you accept them.",
      },
      essential: {
        title: "2. Essential Cookies",
        body: "These cookies are strictly necessary for the platform to function. They cannot be disabled without breaking core functionality. Essential cookies handle:",
        auth: "<strong>Authentication</strong> — keeping you signed in and managing your session securely across pages",
        security:
          "<strong>Security</strong> — supporting account verification steps such as two-factor authentication",
        preferences:
          "<strong>Preferences</strong> — remembering your selected language so content displays in the correct locale",
        body2:
          "These cookies are short-lived and expire automatically when no longer needed — typically within a single session or up to a few days.",
      },
      functional: {
        title: "3. Functional Cookies",
        body: "These cookies enhance your experience by remembering choices you have made. They are set only in response to actions you take on the platform.",
        sessions:
          "<strong>Extended sessions</strong> — keeping you signed in for longer periods so you don't have to log in repeatedly",
        checkout:
          "<strong>Checkout state</strong> — temporarily maintaining context during subscription or payment flows",
        recovery:
          "<strong>Account recovery</strong> — preserving state during the password reset process",
        body2:
          "These cookies are temporary and expire shortly after the relevant action is completed.",
      },
      thirdParty: {
        title: "4. Third-Party Cookies",
        body: "When you interact with our payment provider during checkout, <strong>Stripe</strong> may set its own cookies on your device. These cookies are governed by Stripe's cookie and privacy policies:",
        stripe: "Stripe Privacy Policy",
      },
      analytics: {
        title: "5. Analytics Cookies (Optional)",
        body: "With your consent only, we use <strong>Google Analytics 4</strong> to understand how visitors use the platform (pages visited, traffic sources, key actions such as signing up) so we can improve it. These cookies are not set, and Google's scripts are not loaded, until you choose Accept in the cookie banner.",
        ga: "<strong>_ga</strong> — distinguishes visitors to produce aggregated statistics. Expires after 2 years.",
        gaSession:
          "<strong>_ga_XXXXXXXXXX</strong> — keeps the state of your current session. Expires after 2 years.",
        provider:
          "The provider is Google Ireland Limited (Gordon House, Barrow Street, Dublin 4, Ireland). Data may be transferred to Google LLC in the United States under the EU–US Data Privacy Framework. We have turned off Google's advertising features, so no advertising cookies are set.",
        withdraw:
          "The legal basis is your consent. You can withdraw it at any time by choosing “Cookie settings” in the footer and selecting Reject: the analytics cookies are then deleted and no further data is sent.",
      },
      notUsed: {
        title: "6. What We Do Not Use",
        body: "A11STUDIO does <strong>not</strong> use:",
        analytics: "Analytics cookies without your prior consent",
        advertising: "Advertising or retargeting cookies",
        pixels: "Social media tracking pixels",
        crossSite: "Cross-site tracking technologies",
      },
      managing: {
        title: "7. Managing Cookies",
        body: "You can change or withdraw your analytics choice at any time with “Cookie settings” in the footer. You can also manage or delete cookies through your browser settings. Disabling essential cookies will prevent you from signing in and using authenticated features of the platform. For more information on managing cookies, consult your browser's documentation.",
      },
      privacyRelation: {
        title: "8. Relationship to Privacy Policy",
        body: "This Cookie Policy is part of our broader <doc>Privacy Policy</doc>. For details on how we collect, use, and protect your personal data beyond cookies, please review it.",
      },
      contact: {
        title: "9. Contact",
        body: "If you have questions about our use of cookies, contact us at <email/>.",
      },
    },
  },
  authUrlErrors: {
    registration_closed:
      "Registration is closed. You need an invitation to create an account.",
    invitation_email_mismatch:
      "This invitation was sent to another email. Sign in with the email that received it.",
    invitation_expired: "This invitation has expired.",
    invitation_used: "This invitation has already been used.",
    invitation_invalid:
      "This invitation is no longer valid. You can still create an account without it.",
    email_reserved: "This email is already in use.",
  },
  auth: {
    passwordField: {
      show: "Show password",
      hide: "Hide password",
    },
    oauth: {
      continueWith: "Continue with {provider}",
      or: "or",
      invitationEmailHint:
        "This invitation is for {email}. Use the same email to continue with {provider}.",
    },
    login: {
      metadata: {
        title: "Sign in",
        description:
          "Sign in to your A11STUDIO account to manage your portfolios, collections and services, and reach the clients looking for your work.",
      },
      title: "Hello again",
      forgotPassword: "Forgot password?",
      noAccount: "Don't have an account?",
      signUp: "Sign up",
      emailLabel: "Email Address",
      emailPlaceholder: "you@example.com",
      passwordLabel: "Password",
      passwordPlaceholder: "Enter your password",
      submit: "Sign In",
    },
    register: {
      metadata: {
        title: "Create your account",
        description:
          "Join A11STUDIO free and build a professional portfolio that gets you discovered by the clients, collectors and collaborators looking for artists.",
      },
      title: "Create your account",
      alreadyHaveAccount: "Already have an account?",
      invitationDialog: {
        eyebrow: "Invitation",
        title: "Congratulations, you have an invitation!",
        description: "Create your account to get the benefits.",
        cta: "Create my account",
      },
      logIn: "Log in",
      emailLabel: "Email Address",
      emailPlaceholder: "you@example.com",
      passwordLabel: "Password",
      passwordPlaceholder: "Enter your password",
      submit: "Sign up",
    },
    twoFa: {
      metadata: {
        title: "Verify your identity",
        description:
          "Enter the verification code we sent you to finish signing in to your A11STUDIO account securely.",
      },
      titleValidateEmail: "Validate your email",
      titleDeviceVerification: "Device verification",
      codeSentTo: "We've sent a verification code to",
      havingTrouble: "Having trouble?",
      backToLogin: "Back to login",
      codePlaceholder: "Enter 6-digit code",
      didntGetCode: "Didn't get it?",
      resend: "Send a new code",
      resendIn: "Send a new code in {seconds}s",
      newCodeSent: "We've sent you a new code. Only the latest one works.",
      codeExpired: "This code has expired. Send yourself a new one.",
      checkSpam: "It can take a minute to arrive. Check your spam folder too.",
      sessionExpired: "Your verification session ended. Please log in again.",
    },
    passwordRecovery: {
      metadata: {
        title: "Recover your password",
        description:
          "Reset the password for your A11STUDIO account. Enter your email address and we'll send you a secure recovery link.",
      },
      metadataSent: {
        title: "Check your email",
        description:
          "We've sent a password recovery link to your email address. Follow it to choose a new password for your A11STUDIO account.",
      },
      metadataReset: {
        title: "Set a new password",
        description:
          "Choose a new, strong password for your A11STUDIO account and sign back in.",
      },
      metadataDone: {
        title: "Password updated",
        description:
          "Your A11STUDIO password has been changed. You can now sign in with your new password.",
      },
      title: "Password Recovery",
      subtitle: "Enter your email and we'll send you a recovery link",
      rememberPassword: "Remember your password?",
      needHelp: "Need help?",
      contactSupport: "Contact Support",
      emailLabel: "Email address",
      emailPlaceholder: "your@email.com",
      submit: "Send",
      checkEmailTitle: "Check your email",
      checkEmailSubtitle:
        "We've sent a password recovery link to your email address",
      didntReceiveEmail: "Didn't receive the email?",
      rememberPasswordShort: "Remember your password?",
      tryAgain: "Try again",
      tryAgainIn: "Try again in",
      setNewPasswordTitle: "Set New Password",
      setNewPasswordSubtitle: "Choose a strong password for your account",
      changedYourMind: "Changed your mind?",
      backToSignIn: "Back to Sign In",
      newPasswordLabel: "New Password",
      newPasswordPlaceholder: "Enter your new password",
      resetSubmit: "Reset password",
      successTitle: "Password Updated Successfully",
      successSubtitle:
        "Your password has been changed. You can now sign in with your new password.",
      continueToSignIn: "Continue to Sign In",
    },
    expiresIn: {
      remaining:
        "You have {minutes, plural, =0 {} one {# minute} other {# minutes}}{minutes, plural, =0 {} other { and }}{seconds, plural, one {# second} other {# seconds}} remaining",
    },
  },
  getStarted: {
    metadata: {
      title: "Set up your profile",
      description:
        "Finish setting up your A11STUDIO profile — add your name, details and photo so the right clients can find you.",
    },
    stepOf: "Step {current} of {total}",
    username: {
      label: "Username",
      placeholder: "yourname",
      hint: "3–20 lowercase letters and numbers. You can change it later in Settings.",
    },
    steps: {
      username: {
        title: "Choose your username",
        subtitle: "It's your public link: a11studio.com/your-username",
      },
      profile: {
        title: "Complete Your Profile",
        subtitle: "Tell us a bit about yourself to get started",
      },
      photo: {
        title: "Select your profile photo",
        subtitle: "This will be your face for potential clients",
      },
      plan: {
        title: "Choose Your Plan",
        subtitle: "Select the perfect plan for your creative journey",
      },
    },
    actions: {
      continue: "Continue",
      finish: "Finish",
      continueWithoutBenefits: "Continue without benefits",
      tryAgainLater: "Try again later",
      stepBack: "Step back",
      skipStep: "Skip this step",
      somethingWentWrong: "Something went wrong",
    },
  },
  plans: {
    card: {
      popular: "Popular",
      bestValue: "Best Value",
      getStarted: "Get started",
      goPlan: "Go {planName}",
    },
    price: {
      free: "Free",
      perMonth: "/month",
      yearlyNote: "{monthly}/month billed yearly",
      monthsFree: "{months, plural, one {# month free} other {# months free}}",
      savePercent: "save {percent}%",
      vatIncluded: "VAT included",
    },
    features: {
      unlimited: "Unlimited",
      ofMediaStorage: "of media storage",
      portfolios: "Portfolios",
      collections: "Collections",
      services: "Services",
      mediaCompression: "Media compression",
      mediaCompressionTooltip:
        "Choose your preferred compression level when uploading photos. Balance between image quality and file size to optimize your storage and loading times.",
      aiCredits: "AI Credits",
      aiCreditsTooltip:
        "Leverage AI to automate repetitive tasks. Automatically generate titles, descriptions, and tags for your media based on content analysis, saving you time and effort.",
    },
    portal: {
      loading: "Loading…",
      manageSubscription: "Manage your subscription",
    },
  },
  changeSubscriptionDialog: {
    processing: "Processing...",
    errorTitle: "Something went wrong",
    thisPlanIncludes: "This plan includes:",
    billingCycle: "Billing Cycle",
    total: "Total",
    perMonth: "/month",
    perYear: "/year",
    billedYearly: "{amount} billed yearly",
    vatIncluded: "VAT included",
    paymentMethod: "Payment Method",
    completePayment: "Complete Payment",
    trustPaymentAlt: "Secure payment",
  },
  userBenefitModal: {
    title: "You have a gift waiting",
    description:
      "As a <name>{label}</name>, you get <free>{months, plural, one {# month free} other {# months free}}</free>.",
    claimBelow: "Claim it right below. We will guide you to get the benefit.",
    claimAfterSetup:
      "Once you finish your welcome setup we will guide you to get the benefit.",
    claimNow: "Claim now",
    maybeLater: "Maybe later",
    gotItThanks: "Got it, thanks.",
  },
  pendingDeletion: {
    title: "Your account will be deleted on {date}",
    description:
      "You asked us to delete your account. After that date your media, portfolios and profile are gone for good.",
    invisible: "Until then your account is invisible to everyone else.",
    reopen: "Reopen my account",
    logout: "Log out",
    reopenedToast: "Welcome back. Your account is public again.",
    tooLate:
      "Your account is already being deleted and can no longer be reopened.",
  },
  userAccountBanned: {
    title: "Account Suspended",
    description: "Your account has been suspended due to policy violations.",
    restrictionsLiftedOn: "Restrictions will be lifted on {date}.",
    contactSupport: "Contact support if you think this is a mistake.",
    logout: "Logout",
  },
  emailPreferences: {
    metadata: {
      title: "Email preferences — A11STUDIO",
      description:
        "Update the types of emails you want to receive from A11STUDIO.",
    },
    page: {
      eyebrow: "Email preferences",
      title: "Manage your inbox preferences",
      subtitle:
        "Choose the updates you want to keep, and we'll respect your choice.",
    },
    form: {
      toastUpdated: "Preferences updated",
      managingFor: "Managing preferences for",
      marketingLabel: "Marketing emails",
      marketingDescription: "Product news, launches, and occasional updates.",
      notificationsLabel: "Notifications",
      notificationsDescription: "Account alerts and relevant platform notices.",
      waitlistLabel: "Waitlist updates",
      waitlistDescription:
        "Progress updates about the waitlist and access changes.",
      save: "Save preferences",
    },
  },
  webHeader: {
    accessProfile: "Public Profile",
    goToAtelier: "Go to Atelier",
    signIn: "Sign in",
    openAtelier: "Open Atelier",
    tagline: "The portfolio platform built for artists.",
  },
  editUser: {
    banner: {
      alt: "Banner",
      editTitle: "Edit Banner",
      preview: "Banner Preview:",
      previewAlt: "Banner preview",
      change: "Change banner image",
      remove: "Remove banner",
    },
    upload: {
      uploading: "Uploading… {percent}%",
      processing: "Optimizing and checking your image…",
    },
    avatar: {
      editTitle: "Edit Avatar",
      preview: "Profile Preview:",
      previewAlt: "Profile preview",
      alt: "User avatar",
    },
    profile: {
      editTitle: "Edit Profile",
      professionFallback: "Profession title",
      biographyFallback: "Short biography",
      firstName: {
        label: "First Name",
        placeholder: "Leonardo",
      },
      lastName: {
        label: "Last Name",
        placeholder: "Piero da Vinci",
      },
      profession: {
        label: "Profession",
        placeholder: "Renaissance polymath & professional dreamer",
      },
      shortBio: {
        label: "Short bio about you",
        placeholder:
          "I sketch flying machines at breakfast and dissect curiosity for a living...",
      },
    },
    address: {
      editTitle: "Edit Address",
      noAddress: "No address set",
      updateDescription: "Update your address information below.",
      warningDescription:
        "Warning: Updating your address could affect your discovery and visibility in search results. Only update it if you really need it.",
    },
    categories: {
      title: "Categories",
      editTitle: "Edit Categories",
    },
    contact: {
      title: "Contact & links",
      editTitle: "Edit contact & links",
      description:
        "Add a phone number and social links so clients can reach you. Every field is optional — leave one empty to remove it.",
      empty: "No contact details yet.",
      phone: {
        label: "Phone number",
        placeholder: "+34 684 317 619",
        hint: "Include your country code, e.g. +34. 9–15 digits.",
      },
      instagram: {
        label: "Instagram",
        placeholder: "yourhandle",
        hint: "Username or full Instagram URL (instagram.com/…).",
      },
      facebook: {
        label: "Facebook",
        placeholder: "yourpage",
        hint: "Username/page or full Facebook URL (facebook.com/…).",
      },
      youtube: {
        label: "YouTube",
        placeholder: "yourchannel",
        hint: "Handle or full YouTube URL (youtube.com/…).",
      },
      website: {
        label: "Website",
        placeholder: "https://yourstudio.com",
      },
    },
    update: "Update",
  },
  locationSearch: {
    searching: "Searching locations…",
    noLocations: "No locations found.",
    minCharsHint: "Type at least 3 characters to search.",
  },
  addressForm: {
    label: "Address",
    searchPlaceholder: "Search for your address…",
    saving: "Saving address…",
    confirm: "Save address",
  },
  userCategories: {
    title: "Categories",
    visibilityHint:
      "Choosing a few categories (1–3 recommended) improves your visibility.",
  },
  artists: {
    hiddenNotice: {
      title: "Only you can see this page.",
      body: 'Your account is deactivated, so visitors get a "page not found".',
      cta: "Reactivate in Settings",
    },
    shareProfile: "Share profile",
    backToTop: "Back to top",
    // Prefilled contact subject: "{resource}: {title}", e.g. "Portfolio: Street nights".
    contactSubject: {
      format: "{resource}: {title}",
      resource: {
        portfolio: "Portfolio",
        portfolios: "Portfolios",
        collection: "Collection",
        collections: "Collections",
        service: "Service",
        services: "Services",
        journal: "Journal",
        journals: "Journals",
        media: "Artwork",
        about: "About",
      },
    },
    invite: {
      madeWith: "Made with",
      label: "Portfolio made with a11studio",
      endTitle: "Your work deserves a page like this.",
      cta: "Create your portfolio",
      ctaWaitlist: "Bring your art",
      contactTitle: "Are you a creative too?",
    },
    breadcrumb: {
      goBack: "Go back",
    },
    header: {
      atelier: "Atelier",
      contact: "Contact",
      menu: "Menu",
      signIn: "Sign in",
      signUp: "Sign up",
      nav: {
        profile: "Profile",
        portfolios: "Portfolios",
        collections: "Collections",
        services: "Services",
        journals: "Journal",
        about: "About",
      },
    },
    contactDialog: {
      contactButton: "Contact",
      contactTitle: "Contact {name}",
      contactTitleFallback: "Contact",
      footerKicker: "Like this work?",
      defaultMessage:
        "Hi {name}, I came across your work on A11STUDIO and would love to talk about working together.",
      description: "Send a message directly to this artist.",
      selfContact: "You can't contact yourself.",
      form: {
        nameLabel: "Name",
        namePlaceholder: "Your name",
        emailLabel: "Email",
        emailPlaceholder: "your@email.com",
        subjectLabel: "Subject",
        subjectPlaceholder: "Commission inquiry",
        messageLabel: "Message",
        messagePlaceholder: "Tell the artist about your project...",
        submit: "Send Message",
      },
      sent: {
        title: "Message sent",
        body: "{name} will reply to your email.",
        bodyFallback: "You'll get the reply by email.",
        close: "Close",
      },
    },
    sections: {
      portfolios: "Portfolios",
      collections: "Collections",
      services: "Services",
      journals: "Journal",
      viewAll: "View all",
      viewAllPortfolios: "View all portfolios",
      viewAllCollections: "View all collections",
      viewAllServices: "View all services",
      viewAllJournals: "View all journal entries",
      emptyState: {
        title: "{name} hasn't published any work yet.",
        subtitle: "Check back soon, or reach out to start a conversation.",
        cta: "Get in touch",
      },
    },
    profile: {
      metaTitleLocation: "{name} — {profession} in {location}",
      metaTitleProfession: "{name} — {profession}",
      bannerAlt: "Banner of {name}",
      avatarAlt: "Portrait of {name}",
      bannerRegion: "Profile banner",
      bioRegion: "About",
      connect: "Connect",
      emailLabel: "Email {name}",
      phoneLabel: "Call {name}",
      websiteLabel: "Visit {name}'s website",
      instagramLabel: "{name} on Instagram",
      facebookLabel: "{name} on Facebook",
      youtubeLabel: "{name} on YouTube",
      summaryProfessionLocation:
        "{name}, {profession} based in {location}, showcases their portfolios, collections and services on A11STUDIO.",
      summaryProfession:
        "{name}, {profession}, showcases their portfolios, collections and services on A11STUDIO.",
      summaryLocation:
        "{name}, based in {location}, showcases their portfolios, collections and services on A11STUDIO.",
      summaryFallback:
        "{name} showcases their portfolios, collections and services on A11STUDIO.",
      metaIncomplete: "This artist profile is still being set up on A11STUDIO.",
    },
    editAria: {
      editPortfolio: "Edit portfolio",
      editCollection: "Edit collection",
      editService: "Edit service",
      editJournal: "Edit journal",
      editMedia: "Edit media",
      editAboutPage: "Edit about page",
    },
    pieceCount: "{count, plural, one {# piece} other {# pieces}}",
    showMore: "Show more",
    showLess: "Show less",
    portfolios: {
      metaDescriptionDetailed:
        "Portfolios by {name}, {profession} in {location} — curated bodies of their best work on A11STUDIO.",
      listTitle: "Portfolios by {name}",
      listIntro: "Here are the portfolios by {name}.",
      fromCollection: "{title} (Collection: {collection})",
      pageTitle: "Portfolios",
      metaDescription:
        "Browse {name}'s portfolios on A11STUDIO — curated collections of their best work.",
      empty: "No portfolios yet.",
      galleryEmpty: "This portfolio is currently empty.",
      neighboursNav: "More portfolios",
      previous: "Previous portfolio",
      next: "Next portfolio",
      previousShort: "Previous",
      nextShort: "Next",
    },
    collections: {
      metaDescriptionDetailed:
        "Collections by {name}, {profession} in {location} — projects, trips and series on A11STUDIO.",
      listTitle: "Collections by {name}",
      listIntro: "Here are the collections by {name}.",
      pageTitle: "Collections",
      metaDescription:
        "Browse {name}'s collections on A11STUDIO — curated sets of their work.",
      empty: "No collections yet.",
      galleryEmpty: "This collection is currently empty.",
      neighboursNav: "More collections",
      previous: "Previous collection",
      next: "Next collection",
      previousShort: "Previous",
      nextShort: "Next",
    },
    services: {
      metaDescriptionDetailed:
        "Services offered by {name}, {profession} in {location}. See what's included and get in touch on A11STUDIO.",
      listTitle: "Services by {name}",
      listIntro: "Here are the services offered by {name}.",
      pageTitle: "Services",
      metaDescription:
        "Explore the services offered by {name} on A11STUDIO and get in touch to collaborate.",
      empty: "No services yet.",
      whatsIncluded: "What's included",
      terms: "Terms",
      relatedWork: "Related work",
      viewFullPortfolio: "See the full portfolio",
      neighboursNav: "More services",
      previous: "Previous service",
      next: "Next service",
      previousShort: "Previous",
      nextShort: "Next",
      contactDetail: "Ask about this service",
    },
    journals: {
      metaDescriptionDetailed:
        "Journal entries by {name}, {profession} in {location} — notes, stories and essays on A11STUDIO.",
      listTitle: "Journal by {name}",
      listIntro: "Notes, essays and stories by {name}.",
      pageTitle: "Journal",
      metaDescription:
        "Read journal entries by {name} on A11STUDIO — notes, stories and reflections behind the work.",
      empty: "No journal entries yet.",
      publishedLabel: "Published",
      updatedLabel: "Updated",
      bylineLabel: "Written by",
      untitled: "Untitled",
      neighboursNav: "More journal entries",
      previous: "Previous entry",
      next: "Next entry",
      previousShort: "Previous",
      nextShort: "Next",
    },
    about: {
      metaTitleNamed: "{title} — {name}",
      metaTitleDefault: "About {name}",
      photoAlt: "Portrait of {name}",
      pageTitle: "About",
      metaDescription:
        "Learn more about {name} on A11STUDIO — their story, background and how to get in touch.",
      notShared: "This artist hasn't shared their story yet.",
      heading: "About",
      getInTouch: "Get in touch",
      goToProfile: "Go to profile",
    },
    media: {
      titleFallback: "Artwork by {name}",
      // Label above the H1 when the media has a place: "PLACE / MADRID, SPAIN".
      placeLabel: "Place",
      untitled: "Untitled",
      editAria: "Edit media",
      // Last-resort alt text. The AI pipeline's sanitizeSeoText can null `seo_alt`, and media may
      // be untitled — an empty alt on a content image is invisible to Google Images, which the
      // whole CloudFront/image-sitemap effort exists to serve.
      altFallback: "Artwork by {name} on A11STUDIO",
    },
    fullscreen: {
      enter: "View fullscreen",
      exit: "Exit fullscreen",
    },
    gallery: {
      altFallback: "Artwork on A11STUDIO",
      open: "Open",
      openAria: "Open the full media page",
      share: "Share",
      shared: "Shared",
      copied: "Copied",
      shareAria: "Share this media",
    },
  },
  validation: {
    required: "{field} is required",
    invalid: "Invalid {field}",
    tooLong: "{field} is too long",
    minLength: "{field} must be at least {min} characters",
    maxLength: "{field} must be at most {max} characters",
    email: {
      invalid: "Invalid email address",
    },
    avatarUrlInvalid: "Invalid avatar URL",
    fallbackUrlInvalid: "Invalid fallback URL",
    thumbnailRequired: "Thumbnail is required",
    maxCategories: "Portfolios can have up to {max} categories",
    maxPortfolioItems: "Portfolios can have up to {max} items",
    minCollectionMedia: "At least one media item is required",
    maxCollectionMedia: "Collections can have up to {max} media",
    file: {
      tooLarge: "{field} file size must be less than {mb}MB",
      invalidType:
        "{field} must be an image (JPEG, PNG, WebP, GIF) or a video (MP4, MOV, MPEG)",
    },
    aboutPage: {
      titleType: "Title must be a valid string",
      titleMin: "Title must be at least 5 characters",
      titleMax: "Title must be less than 255 characters",
      descriptionRequired: "Description is required and must be a valid string",
      descriptionType: "Description must be a valid string",
      descriptionMin: "Description must be at least 20 characters",
      descriptionMax: "Description must be at most {max} characters",
      userIdRequired: "User ID is required and must be a valid number",
      userIdPositive: "User ID must be a positive number",
    },
    auth: {
      invalidEmail: "Invalid email",
      invalidPassword: "Invalid password",
      invalidCode: "Invalid code",
      codeLength: "Code must be {length} digits",
      invalidFallbackUrl: "Invalid fallback URL",
    },
    subscription: {
      urlMustBeAppOrigin: "URL must be on the app's origin",
    },
    service: {
      featureTitleRequired: "Feature title is required",
      termTitleRequired: "Term title is required",
    },
    emailPreference: {
      tokenRequired: "Missing token",
    },
    user: {
      usernameAlphanumeric: "Username must be alphanumeric with no spaces",
      usernameReserved: "That username is reserved. Choose another.",
      passwordMustContainNumber: "Password must contain at least one number",
      passwordNoSpaces: "Password cannot contain spaces",
    },
    phone: {
      invalid:
        "Enter a valid phone number, e.g. +34684317619 or 684317619 (9–15 digits).",
    },
    url: {
      instagram:
        "Enter an Instagram username or official URL, e.g. yourhandle or https://instagram.com/yourhandle",
      facebook:
        "Enter a Facebook username/page or official URL, e.g. yourpage or https://facebook.com/yourpage",
      youtube:
        "Enter a YouTube handle or official URL, e.g. yourchannel or https://youtube.com/@yourchannel",
      website: "Enter a valid URL starting with https://",
    },
  },
  fields: {
    charCount: "{count} of {max} characters",
    title: "Title",
    name: "Name",
    surname: "Surname",
    subject: "Subject",
    message: "Message",
    artistId: "Artist ID",
    username: "Username",
    password: "Password",
    profession: "Profession",
    biography: "Biography",
    shortBiography: "Short biography",
    currentPassword: "Current password",
    newPassword: "New password",
    thumbnail: "Thumbnail",
    avatar: "Avatar",
    banner: "Banner",
    photo: "Photo",
    file: "File",
    userId: "User ID",
    mediaId: "Media ID",
    description: "Description",
    seoAlt: "SEO alt text",
    seoTitle: "SEO title",
    seoDescription: "SEO description",
    phoneNumber: "Phone number",
    instagramLink: "Instagram link",
    facebookLink: "Facebook link",
    youtubeLink: "YouTube link",
    websiteLink: "Website link",
  },
  portfolios: {
    toastCreated: "Portfolio created successfully",
    toastUpdated: "Portfolio updated successfully",
  },
  richTextEditor: {
    toolbarAria: "Text formatting",
    formattingToggle: "Show formatting options",
    editorAria: "Text editor",
    placeholder: "Start writing…",
    textStyleAria: "Text style: {style}",
    paragraph: "Paragraph",
    heading: "Heading {level}",
    bold: "Bold",
    italic: "Italic",
    strike: "Strikethrough",
    highlight: "Highlight",
    quote: "Quote",
    horizontalRule: "Horizontal rule",
    highlightAria: "Highlight: {color}",
    noHighlight: "No highlight",
    none: "None",
    textColorAria: "Text color: {color}",
    defaultColor: "Default",
    listAria: "List: {list}",
    noList: "No list",
    bulletList: "Bullet list",
    numberedList: "Numbered list",
    alignmentAria: "Text alignment: {alignment}",
    alignLeft: "Align left",
    alignCenter: "Align center",
    alignRight: "Align right",
    justify: "Justify",
    colors: {
      blackWhite: "Black / White",
      red: "Red",
      orange: "Orange",
      green: "Green",
      blue: "Blue",
      purple: "Purple",
    },
    link: {
      addAria: "Add link",
      editAria: "Edit link",
      urlLabel: "Link URL",
      invalid:
        "That link can't be used. Enter a web address like https://example.com.",
      remove: "Remove",
      add: "Add link",
      update: "Update link",
    },
    image: {
      button: "Add image",
      saveFirst: "Save the journal first to add images",
      picker: "Choose images to add",
      queued: "Waiting: {name}",
      uploading: "Uploading {name}",
      uploadingPercent: "{percent}%",
      processing: "Processing image: {name}",
      failed: "Could not add {name}: {message}",
      retry: "Retry",
      dismiss: "Dismiss",
      statusAria: "Image uploads",
      uploaded: "Image added",
      timeout: "Processing took too long. Try again.",
      genericError: "The image could not be added. Try again.",
      tooLarge: "{name} is larger than {mb} MB.",
      wrongType: "{name} is not a JPEG, PNG or WebP image.",
      limitReached: "A journal can contain at most {max} images.",
      detailsAria: "Selected image",
      alignAria: "Image alignment",
      smaller: "Smaller image",
      larger: "Larger image",
      delete: "Delete image",
      deleteConfirmTitle: "Delete this image?",
      deleteConfirmBody:
        "The image is removed from the text and its file is deleted.",
      deleteConfirm: "Delete",
      cancel: "Cancel",
      deleted: "Image deleted",
      removedFromText:
        "Removed from the text. The file is deleted when you save.",
      deleteFailed: "The image could not be deleted. Try again.",
    },
  },
  atelier: {
    common: {
      viewPublicPage: "View public page",
      viewOnline: "View online",
      cancel: "Cancel",
      save: "Save",
      update: "Update",
      create: "Create",
      close: "Close",
      add: "Add",
      loading: "Loading...",
      expandMedia: "View full size",
      loadMore: "Load more",
      blocked: "Blocked",
      sortable: {
        hint: "Drag the handle to reorder.",
        save: "Update order",
        reset: "Reset",
        autoOrder: "Auto-order",
        autoOrders: {
          newest: "Newest first",
          oldest: "Oldest first",
          recentlyUpdated: "Recently updated",
          leastRecentlyUpdated: "Least recently updated",
        },
        savedToast: "Order updated",
        unsaved: "You have unsaved order changes",
        invalidOrder:
          "We couldn't save this order. Refresh the page and try again.",
        dragHandleLabel: "Reorder {label}",
        moveEarlier: "Move {label} earlier",
        moveLater: "Move {label} later",
        instructions:
          "To pick up an item, press Space or Enter. Use the arrow keys to move it, then press Space or Enter to drop it, or Escape to cancel.",
        pickedUp: "Picked up {label}. Position {position} of {total}.",
        movedOver: "{label} moved to position {position} of {total}.",
        dropped: "{label} dropped at position {position} of {total}.",
        cancelled:
          "Reordering cancelled. {label} returned to position {position} of {total}.",
      },
      moduleCard: {
        edit: "Edit",
        editLabel: "Edit {title}",
        view: "View",
        viewLabel: "View {title} on your public page (opens in a new tab)",
        badgeOnProfile: "On profile",
        badgeNotPublic: "Not public",
        hiddenInactive: "Turn on Public to show it to visitors",
        hiddenEmpty: "Not public yet: add at least one visible media item.",
        hiddenBlocked: "Blocked by moderation. It can't be shown or changed.",
        invalidStatus:
          "We couldn't update this. Refresh the page and try again.",
        statusUpdating: "Saving changes…",
        continueEditing: "Continue editing",
        continueEditingLabel: "Continue editing {title} (unsaved changes)",
        switchWhileSaving: {
          title: "Another item is still saving",
          description:
            "<b>“{title}”</b> is still being saved. You can wait for it to finish or open this one now; the save will still complete.",
          wait: "Wait",
          goTo: "Go to “{title}”",
          openAnyway: "Open anyway",
        },
        switchWithUnsaved: {
          title: "Unsaved changes",
          description:
            "<b>“{title}”</b> has unsaved changes. Opening another one discards them.",
          back: "Go to edit",
          discard: "Discard",
        },
      },
      editingCollection: "Editing collection",
      creatingCollection: "Creating collection",
      editingPortfolio: "Editing portfolio",
      creatingPortfolio: "Creating portfolio",
      editingService: "Editing service",
      creatingService: "Creating service",
      editingJournal: "Editing journal",
      creatingJournal: "Creating journal",
      planLimitReached: "Plan limit reached",
      planLimitDescription:
        "You’ve used <strong>{count}</strong> of <strong>{limit}</strong> {label} allowed on your current plan. Upgrade your plan to create more, or manage your existing {label}.",
      goBack: "Go Back",
      upgradePlan: "Upgrade Plan",
      planLimitToast:
        "You've reached your plan limit for {label} ({count}/{limit}). Upgrade your plan to create more.",
      logout: "Logout",
      logoutConfirmTitle: "Logout",
      logoutConfirmDescription:
        "Are you sure you want to logout? You'll need to sign in again to access your account.",
      completeProfileTitle: "Complete Your Profile",
      completeProfileDescription:
        "You're almost there. Complete your profile setup to unlock all features and get the best experience.",
      continueSettingUp: "Continue Setting Up",
      skipForNow: "Skip for now",
      setupGuide: {
        title: "Setup guide",
        progress: "{percent}% complete",
        shrink: "Shrink setup guide",
        expand: "Expand setup guide",
        close: "Close setup guide",
        steps: {
          fullName: "Add your name and surname",
          profession: "Add your profession",
          avatar: "Upload an avatar",
          location: "Add your address",
          categories: "Add a category",
          portfolio: "Create your first portfolio",
          media: "Upload your first media",
          aboutPage: "Set up your about page",
        },
      },
      metrics: {
        noDataAvailable: "No data available",
        media: "Media",
        storage: "Storage",
        portfolios: "Portfolios",
        collections: "Collections",
        services: "Services",
        aiCredits: "AI Credits",
        planSuffix: "Plan",
      },
      submit: {
        updateCollectionTitle: "Update collection",
        saveCollectionTitle: "Save collection",
        updateCollectionDescription:
          "Your changes will be saved and applied to your live collection.",
        createCollectionDescription:
          "Your collection will be created and saved to your account.",
        updatePortfolioTitle: "Update portfolio",
        savePortfolioTitle: "Save portfolio",
        updatePortfolioDescription:
          "Your changes will be saved and applied to your live portfolio.",
        createPortfolioDescription:
          "Your portfolio will be created and saved to your account.",
        updateServiceLabel: "Update Service",
        createServiceLabel: "Create Service",
        updateServiceTitle: "Update service",
        createServiceTitle: "Create service",
        updateServiceDescription:
          "Your changes will be saved and applied to your live service.",
        createServiceDescription:
          "Your service will be created and saved to your account.",
        updateJournalTitle: "Update journal",
        saveJournalTitle: "Save journal",
        updateJournalDescription:
          "Your changes will be saved to this journal entry.",
        createJournalDescription:
          "Your journal entry will be created and saved to your account.",
      },
    },
    itemsBoard: {
      untitled: "Untitled",
      reorderItem: "Move {label}, position {position}",
      removeItem: "Remove {label}",
      editItem: "Edit {label}",
      itemProcessing: "Processing {label}",
      privateLabel: "Private",
      editLoadFailed:
        "We couldn't load this media. Check your connection and try again.",
    },
    portfolios: {
      pageTitle: "Portfolios",
      pageInfo:
        "Portfolios represent broad categories of your work, such as 'Travel Photography' or 'Wedding Photography'. They are designed to showcase your best pieces to clients and can include both individual media and collections.",
      createButtonLabel: "Create Portfolio",
      emptyStateDescription:
        "No portfolios created yet. Start by grouping your work.",
      loadError: "Something went wrong",
      createTitle: "Create a portfolio",
      editTitlePrefix: "Edit: {title}",
      blockedBadge: "Blocked",
      deletePortfolio: {
        ariaLabel: "Delete portfolio",
        title: "Delete portfolio",
        description:
          "<strong>{title}</strong> will be permanently deleted. This cannot be undone.",
        cancel: "Cancel",
        delete: "Delete",
        successToast: "Portfolio deleted",
      },
      form: {
        blockedNotice:
          "This portfolio has been blocked. You can review it here, but it cannot be edited until the block is lifted.",
        back: "Back",
        next: "Next",
        stepOf: "Step {current} of {total}",
        thumbnailHint: "Add a thumbnail image for your portfolio (required)",
        thumbnailSizeHint:
          "Recommended: 1200 × 800 px, landscape (3:2). Other sizes are cropped to fit.",
        thumbnailAlt: "Thumbnail Preview",
        changeThumbnail: "Change thumbnail",
        titleLabel: "Title",
        titlePlaceholder: "My Portfolio",
        titleInfo:
          "Your title becomes the web address for this portfolio. Pick something clear and specific — you can rename it later, but the address will stay as it is.",
        titleAddressHint:
          "Choose carefully: your title becomes the link people use to find this portfolio, and that link won't change if you rename it later.",
        permalinkLabel: "Link:",
        permalinkFrozenNote:
          "Set when you created this portfolio. It stays the same even if you change the title.",
        descriptionLabel: "Description",
        descriptionPlaceholder: "Describe your portfolio...",
        categoriesLabel: "Categories",
        categoriesCountHint:
          "{count} / {max} categories · Optional. Select categories that describe this portfolio.",
        categoriesVisibilityHint:
          "Choosing a few categories (1–3 recommended) improves your visibility.",
        disciplinesLabel: "Disciplines",
        artStylesLabel: "Art styles",
        disciplinesCountHint: "{count} / {max} disciplines",
        artStylesCountHint: "{count} / {max} art styles",
        showOnProfile: "Show on profile page",
        showOnProfileInfo:
          "When enabled, this portfolio is highlighted on your public artist profile so visitors can find it more easily. You can highlight up to {limit} portfolios on your profile page.",
        highlightLimitReached:
          "You've reached the limit of {limit} highlighted portfolios on your profile page.",
        active: "Public",
        activeInfo:
          "When this is off, the portfolio is hidden from your artist profile and listings. You can still edit it in Atelier.",
      },
      items: {
        noItems: "No media or collections added yet",
        itemsCountLabel: "{count} / {limit} items",
        dragToReorder: "· Drag to reorder",
        countInfo:
          "This count includes each media you add directly, plus every media item inside any collection you add. For example, one collection with 10 images counts as 10 items toward the limit of {limit}.",
        mediaDeleted: "Media deleted and removed from this portfolio",
        privateHint: "Private: won't show on the published portfolio",
      },
      layout: {
        label: "Layout",
        info: "The layout adapts to the visitor's screen size.",
        columnsInfo:
          "For the column layout, the number you pick is the maximum used on large screens. Smaller devices show fewer columns — up to {mobile} on mobile and {tablet} on tablet — so a choice of {max} columns still shows just {mobile} on a phone.",
        ariaGroup: "Portfolio layout",
        recommendationLabel: "Recommended for",
        recommendations: {
          MASONRY:
            "Very different media shapes. Portrait, landscape and square pieces sit together close to their real shape.",
          UNIFORM:
            "A minimalist view. Every piece gets the same calm, equal cell.",
          COLUMN_BASE:
            "Video and small selections. You control the number of columns, so a few pieces or clips get the space they need.",
        },
        columns: "Columns",
        showTitles: "Show titles",
        showTitlesHint:
          "Each piece shows its title above the image, up to two lines.",
      },
    },
    services: {
      pageTitle: "Services",
      pageInfo:
        "Services are the offerings you provide to your clients, such as 'Wedding Photography' or 'Web Design'.",
      createButtonLabel: "Create Service",
      emptyStateDescription:
        "No services created yet. Start by adding what you offer to clients.",
      loadError: "Something went wrong",
      createTitle: "Create a service",
      editTitlePrefix: "Edit: {title}",
      toastCreated: "Service created successfully",
      toastUpdated: "Service updated successfully",
      form: {
        blockedNotice:
          "This service has been blocked. You can review it here, but it cannot be edited until the block is lifted.",
        titleLabel: "Title",
        titlePlaceholder: "Portrait Photography",
        titleInfo:
          "Your title becomes the web address for this service. Pick something clear and specific — you can rename it later, but the address will stay as it is.",
        titleAddressHint:
          "Choose carefully: your title becomes the link people use to find this service, and that link won't change if you rename it later.",
        permalinkLabel: "Link:",
        permalinkFrozenNote:
          "Set when you created this service. It stays the same even if you change the title.",
        descriptionLabel: "Description",
        descriptionPlaceholder: "Describe your service...",
        priceLabel: "Price",
        priceInfo: "Price is optional; leave it at 0.",
        showPrice: "Show price",
        active: "Public",
        activeInfo:
          "When this is off, the service is hidden from your artist profile and listings. You can still edit it in Atelier.",
        showOnProfile: "Show on profile page",
        showOnProfileInfo:
          "When enabled, this service is highlighted on your public artist profile so visitors can find it more easily. You can highlight up to {limit} services on your profile page.",
        highlightLimitReached:
          "You've reached the limit of {limit} highlighted services on your profile page.",
        thumbnailLabel: "Thumbnail",
        thumbnailAlt: "Thumbnail Preview",
        featuresLabel: "What's included",
        featuresPlaceholder: "e.g. 2-hour session",
        termsLabel: "Terms",
        termsPlaceholder: "e.g. 50% deposit required",
        portfolioLinkLabel: "Link to Portfolio (Optional)",
        portfolioSelectPlaceholder: "Select a portfolio...",
        portfolioLinkInfo:
          "Link a portfolio so clients can see related photos of this service.",
      },
    },
    collections: {
      pageTitle: "Collections",
      pageInfo:
        "Collections are simple sets of related media grouped by a specific event or theme, like 'The Wedding of John' or 'Morocco 2026'.",
      createButtonLabel: "Create Collection",
      emptyStateDescription:
        "No collections created yet. Start by adding a set of related media.",
      loadError: "Something went wrong",
      createTitle: "Create a collection",
      editTitlePrefix: "Edit: {title}",
      toastCreated: "Collection created successfully",
      toastUpdated: "Collection updated successfully",
      drawer: {
        addCollection: "Add collection",
        title: "Add collection",
        refreshAria: "Refresh collections",
        hint: "Tap to add · {count} available",
        removeFromSelection: "Remove",
        selectedHeading: "Selected",
        selectedHint: "Use × to remove",
        availableHeading: "Available",
        allSelected: "Everything loaded is already selected",
        addToPortfolio: "Add to portfolio",
        itemCount: "{count, plural, one {# item} other {# items}}",
        emptyTitle: "No collections yet",
        emptySubtitle: "Create your first collection to get started",
        itemsSelected:
          "{count, plural, one {# item selected} other {# items selected}}",
      },
      deleteCollection: {
        ariaLabel: "Delete collection",
        title: "Delete collection",
        description:
          "<strong>{title}</strong> will be permanently deleted. This cannot be undone.",
        cancel: "Cancel",
        delete: "Delete",
        successToast: "Collection deleted",
      },
      form: {
        blockedNotice:
          "This collection has been blocked. You can review it here, but it cannot be edited until the block is lifted.",
        titleLabel: "Title",
        titlePlaceholder: "My Collection",
        titleInfo:
          "Your title becomes the web address for this collection. Pick something clear and specific — you can rename it later, but the address will stay as it is.",
        titleAddressHint:
          "Choose carefully: your title becomes the link people use to find this collection, and that link won't change if you rename it later.",
        permalinkLabel: "Link:",
        permalinkFrozenNote:
          "Set when you created this collection. It stays the same even if you change the title.",
        descriptionLabel: "Description",
        descriptionPlaceholder: "Describe your collection...",
        showOnProfile: "Show on profile page",
        showOnProfileInfo:
          "When enabled, this collection is highlighted on your public artist profile so visitors can find it more easily. You can highlight up to {limit} collections on your profile page.",
        highlightLimitReached:
          "You've reached the limit of {limit} highlighted collections on your profile page.",
        active: "Public",
        activeInfo:
          "When this is off, the collection is hidden from your artist profile and listings. You can still edit it in Atelier.",
      },
      media: {
        sectionLabel: "Media",
        dragToReorder: "· Drag to reorder",
        countInfo:
          "Each media item you add to this collection counts toward this limit. You can include up to {limit} media items in total.",
        countLabel: "{count} / {limit} media",
        noMedia: "No media added yet",
        privateHint: "Private: won't show on the published collection",
        mediaDeleted: "Media deleted and removed from this collection",
      },
    },
    library: {
      folders: "Folders",
      media: "Media",
      emptyFolder: "No media in this folder yet.",
      mediaCount: "{count, plural, one {# item} other {# items}}",
      backToLibrary: "Library",
      clearAllFilters: "Clear all filters",
      filters: "Filters",
      openFilters: "Open filters",
      breadcrumbLabel: "Folder path",
      moreFolders: "Show parent folders",
      selection: {
        toolbar: "Selection",
        clear: "Clear selection",
        count: "{count, plural, one {# selected} other {# selected}}",
        selectPage: "Select all on page",
      },
      move: {
        title: "Move {count, plural, one {# item} other {# items}}",
        description: "Choose the folder to move them to.",
        search: "Find a folder",
        destination: "Destination folder",
        noMatch: "No folder matches that name.",
        current: "Current",
        cancel: "Cancel",
        submit: "Move",
        submitTo: "Move to {folder}",
        moved:
          "{count, plural, one {# item moved} other {# items moved}} to {folder}",
        tooMany: "You can move up to {max} items at a time.",
        expand: "Expand {name}",
        collapse: "Collapse {name}",
        moreMatches:
          "Showing the first {count} matches. Type more to narrow it down.",
      },
      folderActions: "Actions for {name}",
      renameFolder: {
        open: "Rename…",
        title: "Rename folder",
        description: "Choose a new name for “{name}”.",
        submit: "Save name",
      },
      createFolder: {
        open: "New folder",
        title: "New folder",
        descriptionRoot: "It will be created in your library.",
        description: "It will be created inside “{name}”.",
        submit: "Create folder",
      },
      folderResource: {
        portfolio: {
          action: "Create portfolio from folder",
          title: "Create portfolio from folder",
          description: "Start a portfolio with media from “{name}”.",
          replaceEdit:
            "Starting a new portfolio will discard your unsaved portfolio edits. Your saved portfolio won’t change.",
        },
        collection: {
          action: "Create collection from folder",
          title: "Create collection from folder",
          description: "Start a collection with media from “{name}”.",
          replaceEdit:
            "Starting a new collection will discard your unsaved collection edits. Your saved collection won’t change.",
        },
        includeChildren: "Include subfolders",
        publicMediaOnly: "Only public media will be included.",
        continue: "Continue",
        preparing: "Preparing media from the folder…",
        unavailable:
          "Couldn’t load media from this folder. Return to the library and try again.",
        cancel: "Cancel",
      },
      deleteFolder: {
        open: "Delete…",
        openCurrent: "Delete folder",
        title: "Delete folder",
        description: "You are about to delete “{name}”.",
        subfolders: "Any folders inside it are deleted too.",
        itemCount:
          "{count, plural, =0 {It holds no items.} one {It holds # item, subfolders included.} other {It holds # items, subfolders included.}}",
        unknownCount: "We couldn't count its items, so it may hold some.",
        optionsLegend: "What should happen to the items?",
        move: "Move items to Library",
        moveHint: "The items are kept and appear in your Library.",
        delete: "Delete items permanently",
        deleteHint:
          "This can't be undone. The items are also removed from your portfolios and collections.",
        phraseLabel: "Type {phrase} to confirm",
        cancel: "Cancel",
        submit: "Delete folder",
        checking: "Checking folder…",
        deleting: "Deleting…",
        deleted: "Folder deleted",
        moved:
          "{count, plural, one {Folder deleted. # item moved to Library.} other {Folder deleted. # items moved to Library.}}",
        queued:
          "Deletion continues in the background. You'll get a notification when it's done.",
        incompleteFailed:
          "The folder was kept: {failed, plural, one {# item} other {# items}} couldn't be deleted ({deleted} deleted). Confirm again to retry.",
        incompleteNewItems:
          "The folder was kept because new items arrived in it. Confirm again to retry.",
      },
      folderBatchEdit: {
        open: "Edit media…",
        title: "Edit media in folder",
        titleRoot: "Edit media in Library",
        description:
          "Change every item in “{name}”. Fields on Keep stay as they are.",
        descriptionRoot:
          "Change every item at the top of your Library. Fields on Keep stay as they are.",
        includeChildren: "Include subfolders",
        includeChildrenHint:
          "Also change the items in every folder inside this one.",
        summary: {
          titleSet:
            'Title → "{value}" on every item in this {subfolders, select, true {folder and its subfolders} other {folder}}',
          titleRemoved:
            "Title removed from every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
          categoriesSet:
            "Categories → {value} on every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
          categoriesRemoved:
            "Categories removed from every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
          locationSet:
            "Location → {value} on every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
          locationRemoved:
            "Location removed from every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
          visibilityPublic:
            "Visibility → Public on every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
          visibilityPrivate:
            "Visibility → Private on every item in this {subfolders, select, true {folder and its subfolders} other {folder}}",
        },
        skipNote: "Items still processing or blocked are skipped.",
        draftWarning:
          "Some items have unsaved edits. Saving them later replaces this change on those items.",
        apply: "Apply to folder",
        busy: "Applying changes…",
        queued:
          "Your changes are being applied. You'll get a notification when they're done.",
        failed: "Couldn't update the media in this folder. Try again.",
      },
    },
    media: {
      tabs: {
        overallInfo: "Overall Info",
        seo: "SEO",
      },
      upload: {
        maxFilesError:
          "Maximum {max} files allowed. You can add {remaining} more {remaining, plural, one {file} other {files}}.",
        alreadyStagedError:
          "{names} {count, plural, one {is} other {are}} already in this upload.",
        totalTooLargeError:
          "{name} was left out: one upload can hold up to {gb} GB in total.",
        globalCompression: "Compression",
        compressionTooltipTitle: "Compression Level",
        compressionTooltipBody:
          "Controls the balance between quality and file size. Lower compression (VERY_LOW, LOW) preserves more detail but creates larger files. Higher compression (HIGH, VERY_HIGH) reduces file size but may slightly reduce quality. Videos that are already compressed are stored as they are.",
        compressionTooltipHint:
          "Applies to every file. Open a file to change just that one.",
        compressionSmallFileHint:
          "If your photo is already compressed or small (under 5 MB), we recommend choosing normal or lower compression.",
        allFiles: "All files",
        upgradeRequired: "Upgrade to access this feature.",
        aiSeoGeneration: "Generate metadata with AI",
        aiSeoHint:
          "AI writes a title, description and categories that help people find your work on Google.",
        aiSeoBadge: "Metadata will be generated with AI",
        aiSeoTooltipBody:
          "AI looks at your image or video and writes a title, a description and a short image description that help people find your work, in English, Spanish and Portuguese. It never changes the title and description you wrote. If you don't pick a category, AI chooses them for you. If you do, AI keeps yours and only adds a few extra keywords.",
        aiSeoCreditsHint:
          "Costs {imageCost} AI {imageCost, plural, one {credit} other {credits}} per image/GIF, {videoCost} per video. <remaining>You have {count} {count, plural, one {credit} other {credits}} remaining.</remaining>",
        creditsLabel: "{count} {count, plural, one {credit} other {credits}}",
        creditsUsageSummary:
          "{used} {used, plural, one {credit} other {credits}} used · {remaining} left",
        noCreditsTitle: "No AI credits:",
        noCreditsBody:
          "You have used all your AI credits. Upgrade your plan or wait for the next reset.",
        filesCount: "{count}/{max} files",
        maxReached: "Maximum reached",
        dropzoneTitle: "Click to upload",
        dropzoneHint: "or drag and drop",
        dropzoneAddMore: "Add more files",
        preparingFiles: "Preparing files…",
        clearAll: "Clear all",
        clearAllConfirm: "Remove all ({count})",
        clearAllKeep: "Keep",
        dropzoneRemaining:
          "{remaining} {remaining, plural, one {slot} other {slots}} left",
        dropzoneFormats:
          "JPEG, PNG, WebP, GIF up to {imageMb} MB · MP4, MOV, MPEG up to {videoMb} MB",
        dropOverlayTitle: "Drop to add your files",
        dropOverlayFull: "You've reached {max} files. Upload these first.",
        uploadsInProgress:
          "{uploading} {uploading, plural, one {file is} other {files are}} still uploading. You can add {remaining} more.",
        uploadsFull:
          "{uploading} {uploading, plural, one {file is} other {files are}} still uploading. Wait for some to finish before adding more.",
        compressionLabel: "Compression",
        upgradeToAdjust: "Upgrade required",
        previewAlt: "Preview {index}",
        settingsTitle: "Upload settings (affects all)",
        settingsAiOn:
          "On · {used} {used, plural, one {credit} other {credits}}",
        settingsAiOff: "Off",
        cardDetailsHint: "Edit",
        openDetailsAria: "Edit {name}",
        removeAria: "Remove {name}",
        detailsSubtitle: "Changes here only apply to this file.",
        coverTitle: "Cover",
        coverHint:
          "Drag to choose the frame shown on your grid and when shared.",
        coverSliderLabel: "Cover frame",
        coverVideoLabel: "Video frame used as the cover",
        coverUnsupported:
          "This browser can't preview this video, so a frame from its first second will be the cover.",
        detailsDone: "Done",
        notEnoughCreditsForFile: "Not enough credits left for this file",
        gridHint: "Click a file to edit it before uploading.",
        fileSizeLabel: "Size",
        fileTypeLabel: "Type",
        typeImage: "Image",
        typeVideo: "Video",
        aiCostForFile:
          "Uses {count} {count, plural, one {credit} other {credits}}",
        aboutTitle: "About this piece",
        aboutHint:
          "Optional — shown with your work, and AI reads it to write better metadata.",
        titleLabel: "Title",
        titlePlaceholder: "e.g. Sunset over Lisbon",
        descriptionLabel: "Description",
        descriptionPlaceholder: "What it shows, the story behind it",
        locationLabel: "Location",
        locationPlaceholder: "Search a city or place…",
        locationHint:
          "Where it was made or shot. Helps people find your work by place.",
        settingsLocationSome: "{count}/{total} files",
        globalLocationLabel: "Location for all files",
        uploadingTo: "Uploading to {folder}",
        folderLabel: "Folder",
        folderMixed: "Different folders",
        folderCreateIn: "Inside “{folder}”",
        folderCreateCancel: "Cancel",
        globalFolderLabel: "Folder for all files",
        globalLocationHint: "Sets the same place on every file.",
        globalLocationPerFileHint:
          "Need a different place for one file? Click it in the list to set its own location.",
        globalLocationMixed:
          "Your files have different locations. Picking one here replaces them all.",
        globalLocationClear: "Remove location from all files",
        categoriesLabel: "Categories",
        categoriesHint:
          "Up to 5 — what it is, its style, or how it was shot (angle, framing…). Helps people find your work.",
        categoriesAiWillChoose:
          "No category picked — AI will choose them for this file.",
        settingsCategoriesSome: "{count}/{total} files",
        globalCategoriesLabel: "Categories for all files",
        globalCategoriesHint:
          "Sets the same categories (up to 5) on every file.",
        globalCategoriesAiHint:
          "Don't pick any and AI will set them for you when “Generate metadata with AI” is on.",
        globalCategoriesPerFileHint:
          "Need different categories for one file? Click it in the list to set its own.",
        globalCategoriesMixed:
          "Your files have different categories. Picking here replaces them all.",
        globalCategoriesClear: "Remove categories from all files",
        aiNotesTip:
          "Tip: give each file a title, description and location first. AI reads them, so what it writes is more accurate. Click a file to add them.",
        duplicateSummary:
          "{count, plural, one {# file has} other {# files have}} the same name and size as another file in this upload — check for duplicates.",
        replaceDuplicateLabel: "Duplicate, skipped. Check to replace",
        duplicateDialogHint:
          "Another file in this upload has the same name and size. If it's the same picture, remove one of them.",
        createNewMedia: "Create New Media",
        uploadUpToImages:
          "Upload up to {max} files — images (JPEG, PNG, WebP, GIF) or videos (MP4, MOV, MPEG)",
        uploadButton: "Upload {count, plural, one {# file} other {# files}}",
        uploadingInBackground:
          "{count, plural, one {# uploading} other {# uploading}}",
        close: "Close",
        createMedia: "Create media",
        upload: "Upload media",
        storageFullTitle: "Storage full: {used} / {limit} GB used",
        uploadInProgress: "Upload in progress...",
      },
      card: {
        selectMedia: "Select {title}",
        deleteFailed: "Failed to delete media",
        titleLabel: "Title",
        titlePlaceholder: "Enter title",
        descriptionLabel: "Description",
        descriptionPlaceholder: "Enter description",
        locationLabel: "Location",
        locationPlaceholder: "Search a city or place…",
        locationInfo:
          "Where it was made or shot. AI uses it when writing metadata.",
        categoriesLabel: "Categories",
        categoriesInfo:
          "Up to 5 categories that describe this work: what it is, its art style, or the technique used (angle, framing, depth…). They help people find it in search and filters.",
        categoriesRegenerateHint:
          "You changed the categories. After saving, we recommend generating metadata again so the title, description and keywords match them.",
        categoriesAiHint:
          "No category set — AI will choose them the next time you generate metadata.",
        seoTitleLabel: "SEO Title",
        seoTitlePlaceholder: "Enter SEO title",
        seoTitleInfo:
          "The title that appears in search engine results and browser tabs. Helps improve search visibility.",
        seoDescriptionLabel: "SEO Description",
        seoDescriptionPlaceholder: "Enter SEO description",
        seoDescriptionInfo:
          "A brief summary that appears in search results. Helps users understand what the image is about before clicking.",
        altTextLabel: "Alt Text",
        altTextPlaceholder: "Enter alt text for accessibility",
        altTextInfo:
          "A text description of the image for screen readers and when images fail to load. Improves accessibility and SEO.",
        filenameLabel: "Filename",
        filenamePlaceholder: "Enter filename",
        filenameInfo:
          "SEO filename set automatically from the upload or when AI generates metadata. Not editable.",
        lastUpdated: "Last Updated",
        metadataGeneratedLabel: "Metadata Generated",
        activeLabel: "Public",
        activeInfo:
          "Public media shows on its page and in every portfolio and collection it belongs to. Turn it off to hide it everywhere without deleting it — you can turn it back on at any time.",
        visibilityLabel: "Public",
        visibilityActive: "Yes",
        visibilityInactive: "No",
        typeLabel: "Type",
        compressionLabel: "Compression",
        sizeLabel: "Size",
        urlLabel: "URL",
        copyUrl: "Copy URL",
        urlCopied: "URL copied",
        urlCopyFailed: "Could not copy URL",
        coverLabel: "Cover",
        coverChange: "Change cover",
        coverTitle: "Choose a cover",
        coverHint:
          "Drag to choose the frame shown on your grid and when shared.",
        coverSliderLabel: "Cover frame",
        coverVideoLabel: "Video frame used as the cover",
        coverUnsupported:
          "This browser can't play this video, so the cover can't be changed here.",
        coverSave: "Use this frame",
        coverPending: "Updating cover…",
        coverUpdated: "Cover updated",
        coverRejected:
          "That frame can't be used as a cover. The previous cover was kept.",
        coverChangeFailed: "Could not change the cover. Please try again.",
        noPreview: "No preview",
        altFallback: "{username} media",
        untitled: "Untitled",
        editMedia: "Edit Media",
        mediaPreview: "Media Preview",
        viewPublicPage: "View public page",
        generateSeo: "Generate media metadata",
        noCreditsAvailable:
          "No AI credits available. You need at least {imageCost} credit to generate metadata for an image/GIF, or {videoCost} for a video. Please upgrade your plan or wait for credits to reset.",
        generateSeoTooltip:
          "Helps your work get found on Google and Google Images. AI looks at the image or video and writes a title, description, image description and filename. If you haven't set categories it also picks them; if you have, it keeps yours and only adds a few extra keywords.",
        noCreditsSuffix: " (No credits)",
        delete: "Delete",
        deleteTitle: "Delete this media?",
        deleteConfirm: "This cannot be undone.",
        deleteWarningMetadata:
          "All generated metadata — titles, descriptions, SEO text, and tags — will be permanently lost.",
        deleteWarningUsage:
          "If this media is used in a portfolio or collection, it will disappear from there.",
        cancel: "Cancel",
        discardTitle: "Discard Changes?",
        discardBody:
          "Are you sure you want to cancel? All unsaved changes will be lost.",
        keepEditing: "Keep Editing",
        discardChanges: "Discard Changes",
        saveChanges: "Save Changes",
        edit: "Edit",
        close: "Close",
        failed: "Failed",
        failedAria: "This media failed to process",
      },
      batchEdit: {
        title: "Edit selected media",
        description:
          "Change {count, plural, one {# selected item} other {# selected items}}. Fields on Keep stay as they are.",
        fields: {
          title: "Title",
          categories: "Categories",
          location: "Location",
          visibility: "Visibility",
        },
        modes: {
          keep: "Keep",
          set: "Set",
          remove: "Remove",
          public: "Public",
          private: "Private",
        },
        titleInputLabel: "New title",
        titlePlaceholder: "Title for every selected item",
        locationInputLabel: "New location",
        locationPlaceholder: "Search a city or place…",
        hints: {
          titleSet: "Every selected item gets this exact title.",
          titleRemove: "Items show their file name instead.",
          categoriesSet: "Replaces each item's categories, including AI ones.",
          categoriesRemove:
            "Clears every category. AI picks new ones next time you generate metadata.",
          locationSet: "This is where the work was made.",
          locationRemove: "Clears the saved place.",
          visibilityPublic: "Shown on your public pages.",
          visibilityPrivate: "Hidden from your public pages.",
        },
        missing: {
          title: "Enter a title, or choose Remove.",
          categories: "Pick at least one category, or choose Remove.",
          location: "Pick a place from the list, or choose Remove.",
        },
        summaryLabel: "Changes to apply",
        summary: {
          titleSet:
            'Title → "{value}" on {count, plural, one {# item} other {# items}}',
          titleRemoved:
            "Title removed from {count, plural, one {# item} other {# items}}",
          categoriesSet:
            "Categories → {value} on {count, plural, one {# item} other {# items}}",
          categoriesRemoved:
            "Categories removed from {count, plural, one {# item} other {# items}}",
          locationSet:
            "Location → {value} on {count, plural, one {# item} other {# items}}",
          locationRemoved:
            "Location removed from {count, plural, one {# item} other {# items}}",
          visibilityPublic:
            "Visibility → Public on {count, plural, one {# item} other {# items}}",
          visibilityPrivate:
            "Visibility → Private on {count, plural, one {# item} other {# items}}",
        },
        nothingYet: "Nothing will change yet",
        draftConflict:
          "{count, plural, one {# item has} other {# items have}} unsaved edits to these fields; Apply replaces those edits.",
        overLimit: "Limit: select up to {max} items (remove {excess}).",
        busy: "A previous batch edit is still saving.",
        applyCount: "Apply to {count, plural, one {# item} other {# items}}",
        success:
          "{count, plural, one {# item updated} other {# items updated}}",
        failed: "Failed to update media",
      },
      grid: {
        processingTitle: "Processing",
        processingHint:
          "Optimizing your new uploads. Each one joins your library when ready — you can leave this page.",
        processingItem: "Processing…",
        editCount: "Edit ({count})",
        moveCount: "Move ({count})",
        generateSeoCount: "Generate media metadata ({count})",
        generateSeoTitle: "Generate media metadata",
        generateSeoDescription:
          "Generate AI-powered media metadata for {count} selected {count, plural, one {media item} other {media items}}?",
        creditsAvailable: "Credits available:",
        creditsNeeded: "Credits needed:",
        overAiLimit:
          "You selected {total}. We will generate the first {count}; run it again for the other {rest}.",
        aiBusy: "A previous metadata request is still being sent.",
        generateSeoConfirm:
          "{count, plural, one {Generate for # item} other {Generate for # items}}",
        insufficientCredits:
          "Insufficient credits. You need {needed} more credits.",
        deleteCount: "Delete ({count})",
        deleteTitle: "Delete selected media?",
        deleteDescription:
          "{count} selected {count, plural, one {media item} other {media items}} will be permanently deleted.",
        deleteInUse:
          "{count, plural, one {# media item belongs} other {# media items belong}} to portfolios or collections ({portfolios} in portfolios, {collections} in collections). {count, plural, one {It} other {They}} will disappear from there.",
        deleteIrreversible:
          "This cannot be undone. All generated metadata will be permanently lost.",
        overDeleteLimit: "Limit: select up to {max} items (remove {excess}).",
        deleteConfirm: "Delete {count}",
        deleting: "Deleting…",
        deleteFailed: "Failed to delete media",
        deletePartialFailed: "{failed} of {total} media could not be deleted.",
        deleteSuccess:
          "{count} {count, plural, one {media item} other {media items}} deleted.",
        cancel: "Cancel",
        actions: "Actions",
        noMediaFiltered: "No media found. Try a different filter combination.",
        updateItems: "Update {count} {count, plural, one {item} other {items}}",
        confirmUpdatesTitle: "Confirm Updates",
        confirmUpdatesDescription:
          "Are you sure you want to update {count} {count, plural, one {media item} other {media items}}? This action will save all pending changes.",
        updateAll: "Update All",
      },
      search: {
        placeholder: "Search media…",
        clearSearch: "Clear search",
        shapeGroupLabel: "Shape",
        typeGroupLabel: "Type",
        sortLabel: "Sort by",
        allShapes: "All shapes",
        allTypes: "All types",
        shape: {
          SQUARE: "Square",
          LANDSCAPE: "Landscape",
          PORTRAIT: "Portrait",
        },
        sort: {
          created_at_desc: "Newest uploads",
          created_at_asc: "Oldest uploads",
          seo_generated_at_desc: "Metadata generated: newest",
          seo_generated_at_asc: "Metadata generated: oldest",
        },
      },
      status: {
        seoComplete: "SEO complete",
        seoCompleteBody: "SEO title, description and alt text are all set.",
        seoIncomplete: "SEO incomplete",
        seoIncompleteBody:
          "Missing {fields}. Generate them with AI or add them yourself.",
        locationSet: "Location set",
        locationMissing: "No location",
        locationMissingBody:
          "Adding where the work was made helps people find it.",
        active: "Public",
        activeBody:
          "Visible on its public page and everywhere you've placed it.",
        inactive: "Not public",
        inactiveBody:
          "Hidden from its public page, portfolios and collections.",
        inCollections:
          "In {count, plural, one {# collection} other {# collections}}",
        inCollectionsBody: "Hiding this media hides it there too.",
        inPortfolios:
          "In {count, plural, one {# portfolio} other {# portfolios}}",
        inPortfoliosBody:
          "Counts portfolios showing it directly or through one of their collections.",
      },
      /** Shared by the card badge and the type filter so both read the same. */
      mediaType: {
        IMAGE: "Photo",
        GIF: "GIF",
        VIDEO: "Video",
      },
      compressionLevel: {
        VERY_LOW: "Very low",
        LOW: "Low",
        NORMAL: "Normal",
        HIGH: "High",
        VERY_HIGH: "Very high",
      },
      drawer: {
        title: "Add media",
        refreshAria: "Refresh media",
        filterAll: "All",
        hint: "Tap to add · {count} available",
        hintMax: "· up to {max} items",
        removeFromSelection: "Remove",
        selectedHeading: "Selected",
        selectedHint: "Use × to remove",
        availableHeading: "Available",
        allSelected: "Everything loaded is already selected",
        addToPortfolio: "Add to portfolio",
        privateLabel: "Private",
        privateHint: "Private: won't show on the published portfolio",
        emptyTitle: "No media yet",
        emptySubtitle: "Upload your first image to get started",
        itemsSelected:
          "{count, plural, one {# item selected} other {# items selected}}",
        itemsSelectedWithMax:
          "{count} / {max} {count, plural, one {item} other {items}} selected",
        failedAria: "This media failed to process",
      },
      uploadStatus: {
        uploadComplete: "Upload complete",
        uploadingFiles: "Uploading files",
        remaining: "{count} remaining",
        success: "successful",
        failed: "failed",
        allComplete: "All complete",
        queued: "Queued...",
        uploadingPercent: "Uploading... {percent}%",
        doNotCloseWarning: "Keep this page open until the upload finishes",
        processingNotify: "File uploaded, we will notify you when it is ready",
        updating: "Updating...",
        generatingSeo: "Generating metadata...",
        deleting: "Deleting...",
        uploaded: "Uploaded",
        updated: "Updated",
        seoGenerated: "Metadata generated",
        deleted: "Deleted",
        failedFallback: "Failed",
        preparingUpload: "Preparing upload...",
        previewAlt: "Preview",
        noPreview: "No preview",
        unknownFile: "Unknown file",
        requestFailed: "Request failed",
        minimize: "Minimize",
        hide: "Hide upload status",
        expand: "Expand",
        requestFailedCount:
          "{count, plural, one {# item could not be sent} other {# items could not be sent}}",
      },
    },
    contacts: {
      pageTitle: "Contacts",
      pageInfo:
        "Messages people sent you through your contact form. Select one to read the full email.",
      emptyState: "No one has contacted you yet.",
      emptyStateFiltered: "No contacts match this search.",
      openAria: "Open the message “{subject}”",
      table: {
        name: "Name",
        email: "Email",
        subject: "Subject",
        receivedAt: "Received",
      },
      filters: {
        searchPlaceholder: "Search contacts…",
        clearSearchAria: "Clear search",
        orderByAria: "Order by",
        sortAsc: "Sorted oldest first",
        sortDesc: "Sorted newest first",
        orderByOptions: {
          created_at: "Received date",
          updated_at: "Last updated",
          contact_name: "Name",
          contact_email: "Email",
          subject: "Subject",
        },
      },
      dialog: {
        description: "Received on {date}",
        from: "From",
        email: "Email",
        message: "Message",
      },
    },
    notifications: {
      pageTitle: "Notifications",
      pageInfo:
        "Everything that happened on your account. Select one to see its details.",
      emptyState: "You have no notifications yet.",
      emptyStateFiltered: "No notifications match these filters.",
      openAria: "Open the {type} notification",
      referenceValue: "#{id}",
      types: {
        NEW_CONTACT: "New contact message",
        CREATE_UPDATE_MEDIA: "Media created or updated",
        GENERATE_MEDIA_METADATA: "Media metadata generated",
        FAILED_GENERATE_MEDIA_METADATA: "Media metadata generation failed",
        DELETE_MEDIA: "Media deleted",
        BATCH_MEDIA_UPDATE: "Batch media update",
      },
      status: {
        read: "Read",
        unread: "Unread",
      },
      table: {
        type: "Notification",
        status: "Status",
        reference: "Reference",
        updatedAt: "Updated",
      },
      filters: {
        allTypes: "All notifications",
        typeAria: "Filter by notification type",
        unreadOnly: "Unread only",
        orderByAria: "Order by",
        sortAsc: "Sorted oldest first",
        sortDesc: "Sorted newest first",
        orderByOptions: {
          created_at: "Created date",
          updated_at: "Last updated",
          read_at: "Read date",
          type: "Notification type",
        },
      },
      dialog: {
        description: "Last updated on {date}",
        status: "Status",
        readAt: "Read on {date}",
        reference: "Reference",
        updatedAt: "Last updated",
      },
      card: {
        unavailable: "This item is no longer available.",
        contactFrom: "From {name}",
        subject: "Subject",
        name: "Name",
        email: "Email",
        title: "Title",
        publicId: "Media ID",
        untitledMedia: "Untitled media",
        deletedMedia: "This media was deleted",
        batchMediaUpdate: {
          loading:
            "{action, select, DELETE {Deleting the media in “{name}”…} other {Applying your changes to “{name}”…}}",
          success:
            "{action, select, DELETE {“{name}”: {quantity, plural, =0 {no media deleted} one {# media deleted} other {# media deleted}}} other {“{name}”: {quantity, plural, =0 {no media updated} one {# media updated} other {# media updated}}}}",
          error:
            "{action, select, DELETE {Couldn't delete “{name}”} other {Couldn't update the media in “{name}”}}",
          errors: {
            FOLDER_NOT_FOUND:
              "The folder was gone before the change could run.",
            NO_MEDIA: "The folder had no media to change.",
            TOO_MANY_MEDIA:
              "It holds more than {limit} media. Try a subfolder instead.",
            ENQUEUE_FAILED: "It couldn't be started. Try again.",
            UPDATE_FAILED:
              "Something went wrong while saving. Some media may have changed. Try again.",
            STALE:
              "It took too long and was stopped. Check the folder and try again.",
            DELETE_FAILED:
              "Something went wrong while deleting. Some media may already be gone. Try again.",
            DELETE_INCOMPLETE:
              "Some media couldn't be deleted, so the folder was kept. Try again.",
            unknown: "Something went wrong. Try again.",
          },
        },
        thumbnailAlt: "{title} preview",
        noThumbnail: "No preview available",
        seoTitle: "Generated title",
        seoDescription: "Generated description",
        viewMedia: "View in media",
        failedFallback: "It failed without a reported reason.",
        mediaTypeLabel: "Type",
        mediaType: {
          IMAGE: "Photo",
          GIF: "GIF",
          VIDEO: "Video",
        },
        statusWithType: "{status} · {type}",
        status: {
          UPLOADING: "Uploading…",
          UPDATING: "Updating…",
          GENERATING_METADATA: "Generating metadata…",
          COMPLETED: "Ready",
          FAILED: "Processing failed",
        },
      },
    },
    home: {
      shareKitTitle: "Put your portfolio in your bio",
      shareKitDescription:
        "Add this link to your Instagram bio, website and email signature. Every link back helps clients find your work — and helps your profile rank.",
      shareKitLinkLabel: "Your portfolio link",
      shareKitSnippetLabel: "For your website (HTML)",
      shareKitBadgeText: "Portfolio on A11STUDIO",
      shareKitCopy: "Copy",
      shareKitCopied: "Copied",
      pageTitle: "Dashboard",
    },
    nav: {
      dashboard: "Dashboard",
      home: "Home",
      library: "Library",
      collections: "Collections",
      portfolios: "Portfolios",
      services: "Services",
      journal: "Journal",
      misc: "Misc",
      contacts: "Contacts",
      notifications: "Notifications",
      about: "About",
      settings: "Settings",
      closeMenuAria: "Close menu",
    },
    topNav: {
      claimTrial: "Claim {months, plural, one {# month} other {# months}} free",
      accountDeactivated: "Account deactivated",
      accountDeactivatedHint:
        "Your profile is hidden from everyone. Reactivate it from Settings.",
      openMenuAria: "Open menu",
      expandSidebarAria: "Expand sidebar",
      collapseSidebarAria: "Collapse sidebar",
      notificationsAria: "Notifications",
      notificationsTitle: "Notifications",
      notificationsEmpty: "No notifications yet.",
      notificationsEmptyHint:
        "Uploads, AI generations and new messages will show up here.",
      notificationsUnreadAria:
        "Notifications, {count, plural, one {# unread} other {# unread}}",
      notificationsViewAll: "View all",
      notificationsMarkAllRead: "Mark all as read",
      notificationsMarkAllReadTitle: "Mark notifications as read?",
      notificationsMarkAllReadBody:
        "This marks the {count, plural, one {# unread notification} other {# unread notifications}} in this list as read. Anything that arrives afterwards stays unread.",
      notificationsMarkAllReadConfirm: "Mark as read",
      notificationsMarkAllReadCancel: "Cancel",
      upgrade: "Upgrade",
      viewProfile: "Public profile",
      themeLightAria: "Switch to light mode",
      themeDarkAria: "Switch to dark mode",
    },
    journal: {
      entryAria: "Journal entry",
      pageTitle: "Journal",
      pageInfo:
        "Write stories, process notes, and studio updates. Save entries as drafts and publish them when you're ready.",
      createButtonLabel: "New entry",
      createTitle: "New journal entry",
      editTitlePrefix: "Edit: {title}",
      emptyStateDescription:
        "No journal entries yet. Start writing your first story or studio update.",
      loadError: "We couldn't load your journal entries. Please try again.",
      statusPublished: "Published",
      statusDraft: "Draft",
      badgeOfficial: "Official",
      noPublicCategory:
        "No public page yet: add a public category to publish it.",
      toastCreated: "Journal entry created successfully",
      toastUpdated: "Journal entry updated successfully",
      validation: {
        invalidContent: "Journal content must be a valid rich-text document.",
        maxCategories: "Pick up to {max} categories",
        minCategories: "Pick at least {min} category",
      },
      deleteJournal: {
        ariaLabel: "Delete journal entry",
        title: "Delete journal entry",
        description:
          "<strong>{title}</strong> will be permanently deleted. This action cannot be undone.",
        cancel: "Cancel",
        delete: "Delete",
        successToast: "Journal entry deleted",
      },
      form: {
        titleLabel: "Title",
        titlePlaceholder: "Give your journal entry a title",
        coverImageLabel: "Cover image",
        coverImageInfo:
          "Optional header image shown at the top of your journal entry and on its preview card.",
        coverImageHint: "JPEG, PNG, WebP or GIF up to 25 MB.",
        coverImageAlt: "Journal cover image",
        changeCoverImage: "Change cover image",
        removeCoverImage: "Remove cover image",
        contentLabel: "Content",
        contentPlaceholder: "Start writing your journal entry…",
        categoriesLabel: "Categories",
        categoriesInfo:
          "Pick one or two categories so readers can discover this entry.",
        seoSectionTitle: "Search & social preview (optional)",
        seoSectionDescription:
          "Customize how this entry appears in search results. Leave blank to use the title automatically.",
        seoTitleLabel: "SEO title",
        seoTitlePlaceholder: "Custom title for search engines",
        seoDescriptionLabel: "SEO description",
        seoDescriptionPlaceholder: "Short summary for search engines",
        visibilitySectionTitle: "Publishing",
        publishLabel: "Publish entry",
        publishInfo:
          "Published entries are visible to visitors. Turn off to keep this entry as a private draft.",
        officialLabel: "Official studio journal",
        officialInfo:
          "Marks this entry as an official A11STUDIO editorial post rather than a personal artist journal.",
        backToList: "Back to Journal",
      },
    },
    about: {
      pageTitle: "About Page",
      pageInfo:
        "Share your background, artistic journey, and anything else you'd like your audience to know about you.",
      emptyStateDescription:
        "No about page created yet. Share your background and artistic journey.",
      deleteAboutPage: {
        ariaLabel: "Delete about page",
        title: "Delete about page",
        description:
          "Your about page, its title, bio and photo, will be permanently deleted and removed from your public profile. This cannot be undone.",
        cancel: "Cancel",
        delete: "Delete",
        successToast: "About page deleted",
      },
      form: {
        createButton: "Create About Page",
        editButton: "Edit About Page",
        createTitle: "Create About Page",
        updateTitle: "Update About Page",
        titleLabel: "Title",
        titlePlaceholder: "The story behind the canvas",
        descriptionLabel: "Description",
        descriptionPlaceholder:
          "Share your journey as an artist. What inspires you? What drives your creative vision? Let visitors connect with the person behind the art...",
        createSubmit: "Create",
        updateSubmit: "Update",
        photoPreview: "Photo Preview:",
        photoPreviewAlt: "Photo Preview",
        choosePhotoHint:
          "Choose a photo (preferably of yourself) to display on your about page.",
        photoAlt: "About photo",
        changePhoto: "Change photo",
      },
    },
    settings: {
      dangerZone: {
        heading: "Danger zone",
        deactivate: {
          label: "Deactivate account",
          labelDescription:
            "Hide your profile and work from everyone. Nothing is deleted.",
          inactiveLabel: "Your account is deactivated",
          inactiveDescription:
            "Your profile and work are hidden from everyone until you reactivate it.",
          trigger: "Deactivate",
          title: "Deactivate your account?",
          description:
            "Your profile, portfolios and media will be invisible to everyone, and nobody will be able to contact you. Nothing is deleted: you can keep working in your atelier and reactivate your account at any time from Settings.",
          cancel: "Cancel",
          submit: "Deactivate account",
          reactivate: "Reactivate",
          deactivatedToast:
            "Your account is deactivated and hidden from everyone.",
          reactivatedToast: "Your account is public again.",
        },
        delete: {
          label: "Delete account",
          labelDescription:
            "Permanently delete your account and all your work after {days} days.",
          trigger: "Delete",
          title: "Delete your account?",
          description:
            "Your account will be permanently deleted in {days} days.",
          whatHidden: "From now on your profile is invisible to everyone.",
          whatDeleted:
            "After that, your media, portfolios, collections, services and profile data are deleted for good.",
          whatReopen:
            "Changed your mind? Sign in within {days} days and reopen your account. We'll also email you 2 days before.",
          cancelSubscriptionLabel: "Also cancel my subscription now",
          cancelSubscriptionOn:
            "Your plan won't renew again. You keep it until the end of the period you already paid for.",
          cancelSubscriptionOff:
            "Your subscription stays as it is and is cancelled on the day your account is deleted.",
          codeIntro: "To confirm, we'll email you a 6-digit code.",
          sendCode: "Email me a code",
          sendingCode: "Sending…",
          resendCode: "Send a new code",
          codeLabel: "Confirmation code",
          codeSent:
            "We sent it to your email. It expires in {minutes} minutes.",
          codeRequired: "Enter the 6-digit code from the email.",
          wrongCode: "That code is not correct or has expired.",
          codeCooldown: "Wait a minute before asking for a new code.",
          codeDailyLimit:
            "You asked for too many codes today. Try again tomorrow.",
          codeNotSent: "We couldn't send the code. Try again in a moment.",
          alreadyRequested: "Your account is already scheduled for deletion.",
          tooManyAttempts: "Too many attempts. Wait a minute and try again.",
          submit: "Delete my account",
        },
      },
      pageTitle: "Settings",
      account: {
        heading: "Account",
        usernameInfo:
          "Your username appears in your public URL. Pick something short and memorable — you can't change it often.",
        usernameLabel: "Username",
        emailLabel: "Email",
      },
      language: {
        heading: "Language",
        description: "Choose the language for your dashboard",
      },
      security: {
        heading: "Security",
        passwordLabel: "Password",
        passwordDescription: "Update your account password",
      },
      subscription: {
        heading: "Subscription",
        trial: "Trial",
        freeTrialEnds: "Free trial ends {date}",
        renews: "Renews {date}",
        cancels: "Cancels {date}",
        onFreePlan: "You are on the free plan",
        upgrade: "Upgrade",
        change: "Change",
        freePlanName: "Free",
      },
      changePlan: {
        pageTitle: "Change Plan",
        backToSettings: "Back to Settings",
        alreadyOnBest: "You're already on the most powerful plan.",
        currentPlanIs:
          "Your current plan is <strong>{planName}</strong> — there's nothing higher to upgrade to right now.",
        currentPlanFallback: "your current plan",
        goBackToSettings: "Go back to Settings",
        cancel: "Cancel",
      },
      changePassword: {
        triggerLabel: "Change Password",
        title: "Change Password",
        description: "Enter your current password and choose a new one.",
        monthlyLimitReached: "Monthly limit reached",
        usedAllChanges:
          "You've used all {max} password changes for this period.",
        availableAgainOn: "Available again on <strong>{date}</strong>.",
        currentPasswordLabel: "Current Password",
        newPasswordLabel: "New Password",
        newPasswordInfo: "8–20 characters, at least one number, no spaces",
        remainingChanges:
          "{remaining} of {max} {max, plural, one {change} other {changes}} remaining this month",
        resetsOn: " · resets on {date}",
        submit: "Update Password",
        successToast: "Password updated successfully.",
      },
      changeUsername: {
        title: "Change Username",
        description:
          "Choose a new username for your account. Your current one stays reserved for you for {days} days, and links to it keep working.",
        monthlyLimitReached: "Monthly limit reached",
        usedAllChanges:
          "You've used all {max} username changes for this period.",
        availableAgainOn: "Available again on <strong>{date}</strong>.",
        newUsernameLabel: "New Username",
        newUsernameInfo: "3–20 characters, letters and numbers only",
        remainingChanges:
          "{remaining} of {max} {max, plural, one {change} other {changes}} remaining this month",
        resetsOn: " · resets on {date}",
        submit: "Update Username",
        successToast: "Username updated successfully.",
      },
    },
  },
  actions: {
    unauthorized: "Unauthorized",
    titleAlreadyExists: "You already have one with this title. Try another.",
    usernameTaken: "That username is already taken. Try another.",
    usernameReserved: "That username is reserved. Choose another.",
    genericError: "Something went wrong. Please try again later.",
    formDataRequired: "Form data is required",
    passwordRecoveryCooldown:
      "You must wait 1 minute and 30 seconds before trying again",
    noFieldsToUpdate: "No fields to update",
    invalidMediaId: "Invalid media ID",
    unexpectedError: "An unexpected error occurred",
    userIdAndMediaIdRequired: "user_id and media_id are required",
  },
  journals: {
    metadata: {
      title: "Journal",
      description:
        "Notes, essays, and dispatches from A11STUDIO — stories on photography, portfolio craft, and building a quiet home for visual work.",
    },
    label: "Journal",
    breadcrumbAria: "Breadcrumb",
    home: "Home",
    tabsAria: "Journal categories",
    all: "All",
    searchPlaceholder: "Search…",
    searchLabel: "Search the journal",
    searchSubmit: "Search",
    searchClear: "Clear search",
    noResults: "No journal entries match your search.",
    listAria: "Journal entries",
    empty: "No journal entries yet.",
    backToJournal: "All journal entries",
    bylineLabel: "By",
    publishedLabel: "Published",
    updatedLabel: "Updated",
    neighboursNav: "More journal entries",
    previous: "Previous entry",
    next: "Next entry",
    previousShort: "Previous",
    nextShort: "Next",
    showAll: "Show all journals",
    categoryMetadata: {
      title: "{category} · Journal",
      description:
        "{category} entries from the A11STUDIO journal: notes, essays, and dispatches on photography and building a quiet home for visual work.",
    },
    categoryHeading: "Journal: {category}",
    notFound: {
      heading: "This journal page doesn't exist",
      body: "The category or entry you were looking for isn't here. It may have moved or been removed.",
    },
  },
};

export type Messages = typeof messages;
export default messages;
