# System Design: FileHub / Data Processing Pipeline

## 1. Executive Summary
This system is a robust data processing platform designed to ingest various file formats (PDF, CSV, JSON, Excel, XML), process them (including OCR for PDFs), merge the data into a unified structure, and serve analytics via a REST API. It leverages AWS cloud services (S3, SQS, Textract) for scalability and a local PostgreSQL database for efficient data querying.

## 2. Architecture Overview

The system follows an event-driven microservices-like architecture, consisting of three main components:
1.  **Backend API (Node.js)**: Handles user interactions, file uploads, and data retrieval.
2.  **OCR Service (Node.js)**: Asynchronously processes PDF documents using AWS Textract.
3.  **Data Pipeline (Python)**: Orchestrates data ingestion, validation, merging, and storage.

### High-Level Diagram

```mermaid
graph TD
    User((User))
    
    subgraph "Backend Layer"
        API[Node.js API Server]
    end
    
    subgraph "Storage Layer"
        S3[AWS S3 Bucket]
        DB[(PostgreSQL)]
    end
    
    subgraph "Processing Layer"
        OCR[OCR Service (Node.js)]
        Textract[AWS Textract]
        SQS[AWS SQS Queue]
        Pipeline[Python Pipeline]
    end

    User -- "Uploads Files" --> API
    User -- "Views Analytics" --> API
    
    API -- "Stores Raw Files" --> S3
    API -- "Queries Data" --> DB
    
    S3 -.-> OCR
    OCR -- "Extracts Tables" --> Textract
    OCR -- "Saves CSV" --> S3
    
    S3 -- "Event Notification" --> SQS
    SQS -- "Triggers" --> Pipeline
    
    Pipeline -- "Reads 5 Files" --> S3
    Pipeline -- "Merges Data" --> Pipeline
    Pipeline -- "Saves Merged CSV" --> S3
    Pipeline -- "Saves Merged Data" --> DB
```

## 3. Component Details

### 3.1. Node.js Backend Server (`server.js`)
*   **Role**: The entry point for the application.
*   **Tech Stack**: Express.js, `pg` (PostgreSQL client), `multer` (file handling), `@aws-sdk/client-s3`.
*   **Key Responsibilities**:
    *   **File Upload**: Accepts multi-part form data uploads. Files are temporarily stored locally using `multer` before being uploaded to the `incoming/` folder in the AWS S3 bucket (`bnphack`).
    *   **Data Serving**: Exposes REST endpoints to fetch analytical data from the PostgreSQL database.
    *   **Status Checks**: Checks S3 for the existence of the final output file (`output/merged_customers.csv`).
    *   **Download**: Streams the processed merged file from S3 to the client.

### 3.2. OCR Service (`ocr_pdftocsv.js`)
*   **Role**: Specialized worker for converting unstructured PDF data into structured CSV format.
*   **Tech Stack**: Node.js, `@aws-sdk/client-textract`, `@aws-sdk/client-s3`.
*   **Workflow**:
    1.  Triggered for PDF files in S3.
    2.  Sends the document to **AWS Textract** for table analysis.
    3.  Polls for job completion.
    4.  Parses the returned blocks to reconstruct tables.
    5.  **Normalization**: Maps raw headers to a canonical schema (e.g., "Trade Date" -> "TradeDate").
    6.  **Validation**: Filters out invalid rows based on key columns.
    7.  **Output**: Saves the structured data as `_structured_trades.csv` back to S3 `incoming/`. Exceptions are saved to `_structured_trades_exceptions.csv`.

### 3.3. Data Pipeline (`pipeline.py`)
*   **Role**: The core ETL (Extract, Transform, Load) engine.
*   **Tech Stack**: Python, `pandas`, `boto3`, `sqlalchemy`, `xml.etree.ElementTree`.
*   **Workflow**:
    1.  **Trigger**: Listens to an AWS SQS queue (`pipeline-start`) for file upload events.
    2.  **Synchronization**: Waits until exactly 5 valid processed files (excluding raw PDFs) are present in the S3 `incoming/` directory.
    3.  **Ingestion**: Loads data from CSV, JSON, Excel, and XML files into Pandas DataFrames.
    4.  **Standardization**: Renames columns to snake_case and ensures a `customer_id` exists.
    5.  **Merging**: Uses the JSON dataset as the master record and performs left joins with other datasets on `customer_id`.
    6.  **Storage**:
        *   **S3**: Saves the final merged dataset to `output/merged_customers.csv`.
        *   **Database**: Replaces the `merged_customers` table in PostgreSQL with the new data.

### 3.4. Database Schema (PostgreSQL)
The system relies on a single denormalized table `merged_customers` for analytics.
*   **Primary Key**: `customer_id`
*   **Key Columns**:
    *   `name`, `email`, `age`, `gender` (Demographics)
    *   `transaction_id`, `amount`, `transaction_type` (Financials)
    *   `fraud_flag` (Risk Analysis)
    *   `merchant_category`, `product_category` (Behavioral)

## 4. Data Flow Scenarios

### Scenario A: File Upload & Processing
1.  **Upload**: User uploads `data.pdf`, `customers.json`, `transactions.csv` via the Web UI.
2.  **Storage**: Server saves them to S3 `incoming/`.
3.  **OCR**: `ocr_pdftocsv.js` picks up `data.pdf`, converts it to `data_structured_trades.csv`, and saves it to S3.
4.  **Pipeline Trigger**: SQS receives a notification. `pipeline.py` wakes up.
5.  **Wait**: Pipeline waits until it sees 5 non-PDF files (e.g., the converted CSV + 4 others).
6.  **ETL**: Pipeline merges all 5 files.
7.  **Finalize**: Merged data is pushed to Postgres and S3 `output/`.

### Scenario B: Analytics Dashboard
1.  **Request**: User opens the dashboard. Frontend calls `GET /transactions/summary`.
2.  **Query**: Server executes `SELECT COUNT(*)... FROM merged_customers` against Postgres.
3.  **Response**: JSON data is returned and charts are rendered.

## 5. Technology Stack Summary

| Component | Technology | Description |
|-----------|------------|-------------|
| **Runtime** | Node.js (v18+) | Backend Server & OCR Script |
| **Runtime** | Python (v3.9+) | Data Pipeline & ETL |
| **Database** | PostgreSQL | Relational storage for analytics |
| **Cloud Storage** | AWS S3 | Object storage for raw & processed files |
| **ML Service** | AWS Textract | OCR for PDF documents |
| **Queue** | AWS SQS | Event decoupling for pipeline trigger |
| **Libraries** | Express, Pandas, Boto3 | Core frameworks |

## 6. Configuration & Environment
*   **AWS Region**: `ap-south-1`
*   **S3 Bucket**: `bnphack`
*   **DB Connection**: `localhost:6000`, User: `postgres`, DB: `bnphack`
