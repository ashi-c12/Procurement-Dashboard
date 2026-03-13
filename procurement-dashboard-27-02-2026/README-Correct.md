## 🧮 Procurement Forecasting Dashboard

An end-to-end **Procurement Forecasting Dashboard** built using **React (Vite + TypeScript + Tailwind)** and **FastAPI (Python)**.  
This system integrates historical procurement data, performs SKU-level forecasting, highlights data discrepancies, and visualizes insights interactively.

---

### 🚀 Features Overview

#### 🧭 Dashboard Highlights
- **Summary View:** Procurement trends over time, top products, vendor treemap.  
- **Procurement Detail:** Monthly SKU-level analysis for procurement quantities.  
- **Stock Detail:** Visual comparison between stock and procurement data.  
- **Data Discrepancies:** Identify SKUs with missing months of data and investigate root causes.  
- **Forecast Tab:** 3-month forecasts for SKUs with >50% data availability; group results by vendor or item code.  
- **Chat Agent:** Conversational interface for historical or forecast insights.  
- **Upload & Train:** Upload new datasets to retrain models and auto-generate new forecasts.  
- **Email Notifications:** Automated mail triggers for forecast delivery and upload confirmations.

---

### 🗂️ Project Structure

PROCUREMENT-DASHBOARD/
│
├── api/
│ ├── server.py # FastAPI endpoints
│ ├── init.py
│
├── app/
│ ├── data/
│ │ ├── History.xlsx # Procurement history data
│ │ └── Stock.xlsx # Stock details
│ ├── io_utils.py # Excel parsing and preprocessing
│ ├── model_utils.py # Model selection and metrics
│ ├── pipeline.py # Forecast training + inference pipeline
│ ├── config.yaml # Configuration and parameters
│ └── train.py # Model execution script
│
├── outputs/
│ ├── forecasts_latest.csv # Final forecast results
│ └── forecasts_meta.json # Model metadata
│
├── src/
│ ├── Backend/ # TypeScript ↔ Python bridge
│ ├── components/ # Dashboard tabs & UI components
│ │ ├── ProcurementDashboard.tsx
│ │ ├── StockDetailTab.tsx
│ │ ├── DiscrepanciesTab.tsx
│ │ ├── ForecastsTab.tsx
│ │ └── InsightsChatTab.tsx
│ ├── App.tsx
│ ├── main.tsx
│ ├── index.css
│ └── vite-env.d.ts
│
├── requirements.txt # Python dependencies
├── package.json # Node dependencies
├── .env.example # Sample environment file
├── tailwind.config.js
├── vite.config.ts
└── README.md


---
#### ⚙️ Setup Instructions

##### 🧠 1. Backend (FastAPI)

Create a virtual environment  
`python -m venv .venv`  

Activate the environment  
`source .venv/bin/activate` (Windows: `.venv\Scripts\activate`)  

Install dependencies  
`pip install -r requirements.txt`  

Start the FastAPI server  
`uvicorn api.server:app --host 0.0.0.0 --port 8000 --reload`  

**API Base URL:** [http://localhost:8000](http://localhost:8000)

---

##### 💻 2. Frontend (React)

Install Node dependencies  
`npm install`  

Start the dev server  
`npm run dev`  

**Frontend URL:** [http://localhost:5173](http://localhost:5173)  

If your API runs on another port, update it in `/src/Backend/api.ts` or create a `.env` file:  
`VITE_API_BASE=http://localhost:8000`

---

##### 🧰 3. Common Commands

**Backend**  
`uvicorn api.server:app --port 8000 --reload`  

**Frontend**  
`npm run dev`  
`npm run build`  
`npm run preview`  

**Git**  
`git add .`  
`git commit -m "Update dashboard and backend pipeline"`  
`git push origin main`

---
.venv\Scripts\activate
uvicorn api.server:app --host 0.0.0.0 --port 8000 --reload
#python -m pip install -r requirements.txt to instal all libraires at once