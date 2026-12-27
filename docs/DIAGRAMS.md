# Diagram source

The pictures in [ARCHITECTURE.md](../ARCHITECTURE.md) are drawn from this Mermaid text. They are kept as pictures because GitHub does not always draw Mermaid. Change the text here first, then draw the pictures again.

## System

```mermaid
flowchart TB
  person([Person in a browser])
  client([Outside MCP client])
  llm([AI provider])

  subgraph server [" "]
    web[Web API]
    genie[Genie, the AI agent]
    mcp[MCP server, eight tools]
    rules[Rules and commerce<br/>plain code]
  end

  db[(PostgreSQL)]
  data[/Official food data<br/>read only/]

  person -->|session cookie| web
  client -->|bearer token| mcp
  web -->|chat message| genie
  genie <-->|text and tool choices| llm
  genie -->|own token| mcp
  web --> rules
  mcp --> rules
  rules --> db
  rules --> data

  classDef trusted fill:#205B46,stroke:#205B46,color:#ffffff
  class rules trusted
```

## From request to order

```mermaid
sequenceDiagram
  participant P as Person
  participant G as Genie
  participant S as Server rules
  participant D as PostgreSQL

  P->>G: One idli sambar, no nuts, under 300
  G->>S: search, then add_to_cart
  Note over G,S: Code adds the allergy<br/>and limit it heard
  S->>D: Save the rules, check the dish
  G->>S: preview_order
  S->>D: Save a confirmation and its fingerprint
  G-->>P: Exact dishes, total, time and address
  P->>G: Yes
  Note over G,S: Code reads the yes.<br/>The AI is not asked
  G->>S: place_order
  S->>D: Lock, compare, check every rule again
  alt Nothing changed and every rule holds
    S-->>P: One order and its receipt
  else Changed, expired, used or unsafe
    S-->>P: No order, and the reason
  end
```

## Data

```mermaid
erDiagram
  users ||--o{ tokens : "signs in with"
  users ||--o{ constraints : "is protected by"
  users ||--|| carts : has
  carts ||--o{ cart_items : holds
  users ||--o{ previews : "is shown"
  previews |o--o| orders : "makes at most one"
  orders ||--o{ order_items : contains
  users ||--o{ receipts : "can read"
  users ||--o| chats : continues
  users ||--o{ groups : hosts
  groups ||--o{ group_members : includes
```
