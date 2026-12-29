# Kenean Sales & Collection Manager

A full-stack business management application for daily sales, inventory movements, customer collections, personal contributions, financial settlements, and workday operations.

**Live Application:** https://kenean-sales-manager.vercel.app/  
**Repository:** https://github.com/belaaa27/kenean-sales-manager

---

## Overview

Kenean Sales & Collection Manager is designed to simplify and organize the daily business operations of a sales and distribution business.

The system brings sales recording, stock management, customer payments, financial obligations, and operational reconciliation into one application.

Rather than treating sales and collections as isolated activities, the application connects them through workday-based business processes and financial records.

## Key Features

### Sales Management
- Record daily sales.
- Associate sales with customers.
- Search customers by name, city, and phone number.
- Create new customers directly from the sales workflow.
- Track recorded sales and sale balances.
- Manage controlled sale void operations.

### Customer Management
- Centralized customer directory.
- Customer profiles with name, city, phone, and notes.
- Search and filter customers.
- Active and inactive customer management.
- Searchable customer selection throughout sales and collection workflows.

### Customer Payments & Collections
- Record customer payments.
- Allocate payments to relevant sales and outstanding balances.
- Track customer debt and uncovered sale balances.
- Support different payment methods.
- Maintain payment records and allocation history.

### Personal Contributions & Recovery
- Record personal contributions covering customer-related financial obligations.
- Track active contributions and recovered amounts.
- Allocate customer payments toward contribution recovery.
- Monitor outstanding personal contributions.

### Inventory & Stock Management
- Record stock movements and daily product loads.
- Track sales-related stock movements.
- Reconcile expected and physical stock returns.
- Manage stock discrepancies and operational records.

### Financial Settlement
- Calculate daily sales obligations.
- Track customer payments and personal contributions separately.
- Record admin remittances.
- Calculate company shortages and applicable penalties.
- Finalize daily financial settlements.

### Workday Management
- Manage business workdays.
- Connect sales, stock, payments, and financial records to workdays.
- Enforce financial settlement requirements.
- Require physical stock reconciliation before workday closure.

### Data Retention
- Preview records eligible for retention.
- Identify records requiring review.
- Export retention audit data.
- Acknowledge exports.
- Perform controlled deletion using snapshot validation and audit safeguards.

## Technology Stack

| Area | Technologies |
|---|---|
| Frontend | React, TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS v4 |
| Backend | Node.js, Express |
| Database | TiDB Cloud |
| API | REST API |
| Hosting | Vercel |

## Architecture

The application uses a separated frontend and backend architecture.

- **Frontend:** React and TypeScript provide the application interface and business workflows.
- **Backend:** Express provides the REST API under `/api/v1`.
- **Database:** TiDB Cloud stores application and business records.
- **Deployment:** Vercel hosts the production application.

The application uses workday-based business operations to connect sales, inventory, collections, and financial settlement processes.

## Business Rules

The application incorporates business-specific financial controls, including:

- Daily sales obligations must be remitted to the administrator.
- Customer payments and admin remittances are tracked separately.
- A 10% penalty applies when the required remittance is not completed by the configured deadline.
- Personal contributions can cover customer-related obligations and subsequently be recovered.
- Workday closure requires physical stock return reconciliation.

These controls help maintain consistent financial records and operational accountability.

## Getting Started

### Prerequisites

- Node.js and npm.
- Access to a configured TiDB database.
- Required application environment variables.

### Installation

Clone the repository:

```bash
git clone https://github.com/belaaa27/kenean-sales-manager.git
```

Navigate into the project:

```bash
cd kenean-sales-manager
```

Install dependencies:

```bash
npm install
```

Configure the required environment variables for the frontend, backend, and database connection. Use the project's existing configuration as the reference. Never commit credentials or environment files.

### Run Locally

Start the backend API:

```bash
npm run dev:api
```

Start the frontend development server in another terminal:

```bash
npm run dev
```

The local development environment uses:

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:3001`

### Production Build

```bash
npm run build
```

### Code Verification

```bash
npx tsc --noEmit
npm run lint
```

The backend TypeScript configuration can also be checked using the project's server TypeScript configuration.

## Project Status

The application is deployed and actively developed.

Completed implementation areas include:

- Data retention management.
- Customer Directory improvements.
- Searchable customer selection.
- Sales management customer workflows.
- Customer payment and contribution workflows.
- Financial settlement and workday closure workflows.

The tested workflows have been verified in the browser. Production deployment is available at the live application URL.

## Security

This project uses a connected database and production environment configuration.

- Never commit `.env` files or credentials.
- Do not publish database connection strings, access tokens, or API keys.
- Do not use production credentials in public examples.
- Avoid publishing real customer information or sensitive business records.
- Review configuration and repository history before sharing additional files publicly.

## License

No open-source license has currently been assigned.

Unless a license is added, the source code remains subject to the default copyright protections. Public repository visibility does not automatically grant permission to reuse, modify, or redistribute the code.

---

**Built with React, TypeScript, Node.js, Express, and TiDB.**
