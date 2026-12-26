# Personal Hiking & Outdoor Places App — Product Vision (PRD)

## Why We Are Building This

Planning and remembering hikes and outdoor places today is fragmented across closed silos:

- **Google Maps** holds general places ("I want to go here someday") with a clean map experience, but cannot store hiking routes (*rutas*), has weak private journaling, cripples data export (missing coordinates), and offers no personal API.
- **Wikiloc** (and similar trail apps like AllTrails/Komoot) hold specific hiking routes, but are route-only, noisy with duplicates, paywalled, and hostile to programmatic/AI access.
- **Social discovery** (TikTok, Instagram Reels, blogs, recommendations) happens everywhere, with no single personal place to anchor those finds geographically and let them evolve.
- **Open-source travel apps** (`TREK`, `AdventureLog`, `Wanderer`) lean either toward bloated vacation/holiday planners (flights, lodging, budgets) or rigid GPX-only track databases.
- **None of them are agent-first:** you cannot cleanly connect an AI agent to your personal map and private taste history to plan trips, cross-reference spots, or research new hikes tailored to what you actually loved.

## End Goal

A lean, personal, self-owned **spatial bookmark and private outdoor journal** — built around one clean core application with multiple interfaces on top:

- **Human visual interface(s):** A fast, clean, Google-Maps-style map experience to drop spots, browse by geography, organize lists, open saved links, and keep private visit notes. (Starting web/desktop or cross-platform, with room to grow into Android and other platforms over time.)
- **Agent interface(s):** Full programmatic access (HTTP API, CLI, MCP) sharing the exact same core so any AI agent can read, query, enrich, and organize your personal outdoor data for open-ended workflows (trip planning, taste-based research, spot curation, and beyond).

## Core Concepts

- **Spot:** The central primitive — a spatial point on the map. Designed primarily around hiking and outdoor activities, while generic enough that saving any place works naturally for free.
- **Multi-Source Links:** A single spot can hold **0 to N external links** (Wikiloc, Google Maps, TikTok, Instagram Reels, web pages, etc.). A spot discovered via a Reel can later gain a Google Maps trailhead pin and a Wikiloc *ruta* without splitting across apps.
- **Flat Lists:** Simple, flexible, many-to-many lists for grouping spots (by region, trip, mood, season, or status). Geography itself provides spatial hierarchy on the map.
- **Private Notes & Visit Log:** Personal, private notes and memories attached to a spot — why you saved it, when you went, and what you honestly loved or disliked.

## Explicit Non-Goals

- **Not a social network or public discovery engine** — external platforms and your agent bring discovery *in*.
- **Not an offline turn-by-turn trail GPS navigator** — dedicated outdoor apps and GPS watches handle live on-trail navigation.
- **Not a holiday/vacation manager** — no flights, hotel bookings, budgets, or packing checklists.
- **Not "Google Maps v2"** — no maintaining a global POI database; spots link out to existing platforms when needed.
- **Not multi-tenant SaaS** — single-owner personal software (with simple auth gating when hosted remotely), deploy-agnostic (run locally, self-hosted, or in the cloud).

## High-Level Direction

- **V0 — Core App & Human Map Experience:** Establish the clean, deploy-agnostic core database/API and a fast, enjoyable map interface to store spots, links, lists, and private notes — architected from day one so agent interfaces plug straight in.
- **V1+ — Agent Access & Enrichment:** Expose full CLI and MCP interfaces over the shared core, plus iterative outdoor enhancements (e.g., optional GPX track display, mobile/Android experience, richer capture & agent workflows).
