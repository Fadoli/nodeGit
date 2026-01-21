# GitViewer: Proper SVG Graph Implementation Plan

This document outlines the roadmap for building a professional, high-fidelity SVG Git graph. We are moving away from character-based rendering to a structured vector-graphics approach.

## Phase 1: The Graph Data Model (Backend)
Instead of sending ASCII strings to the frontend, the backend will process the topology into a logical structure.

- **Topology Extraction**: Parse `git log --graph` to build a `Graph` object consisting of:
  - **Nodes**: Commits with specific `(row, column)` coordinates.
  - **Edges**: Connections between commits (parent/child relationships).
- **Metadata Integration**:
  - **Branches List**: Include full branch metadata (name, remote, isHead).
  - **Stash List**: Include all stashes with their logical positions.
- **Internal Representation**: Implement a `GitGraph` class that manages the node-link data.
- **JSON API**: Return a consolidated JSON object: `{ nodes: [...], edges: [...], branches: [...], stashes: [...] }`.

## Phase 2: SVG Rendering Engine (Frontend)
Replace the character grid with a dynamic SVG canvas.

- **The Coordinate System**: 
  - `Node X`: `column * 20px` (more spacing than ASCII).
  - `Node Y`: `row * 32px`.
- **Fluid Connections (Bezier Curves)**:
  - Use SVG `<path>` elements with Cubic Bezier curves (`C` commands) to connect nodes.
  - Smooth out transitions where branches split or merge.
- **Layered Layout**:
  - **Layer 0 (Background)**: SVG Paths (the lines).
  - **Layer 1 (Middle)**: Commit Nodes (interactive circles).
  - **Layer 2 (Foreground)**: Metadata (Commit info, Ref badges).

## Phase 3: Smart Track Coloring
Implement persistent, logical coloring for branches.

- **Track Persistence**: Assign a stable color to a "track." If a branch moves columns, the color follows the line, not the column index.
- **Stash Visualization**: Special rendering for stash objects (e.g., dotted lines or specialized icons).
- **Merge/Split Logic**: Better visual distinction for merge commits (e.g., larger nodes or multi-line arrival).

## Phase 4: Interactivity & Performance
- **Ancestry Highlighting**: Hovering over a node highlights its entire parent/child path.
- **Virtualization**: Only render SVG elements for the visible portion of the log to ensure 60fps scrolling in large repos.
- **Selection State**: Sync the SVG node state with the commit list selection.

---
*Next Action: Refactor the backend parser to generate a Node/Edge JSON model.*