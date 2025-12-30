import express from "express";
import pkg from "pg";
import multer from "multer";
import cors from "cors";
import fs from "fs";

import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";

const { Pool } = pkg;
const app = express();
app.use(cors());

// -------------------------------
// PostgreSQL Pool
// -------------------------------
const pool = new Pool({
  user: "postgres",
  host: "localhost",
  database: "bnphack",
  password: "Booty@04",
  port: 6000, // change if needed
});

// -------------------------------
// Multer (for temporary local storage)
// -------------------------------
const upload = multer({ dest: "uploads/" });

// -------------------------------
// AWS S3 (SDK v3)
// -------------------------------
const REGION = "ap-south-1";
const BUCKET_NAME = "bnphack";

const s3 = new S3Client({ region: REGION });
app.use(cors({
  origin: "*", 
  methods: ["GET", "POST"],
  credentials: true
}));


// -------------------------------
// Root Route
// -------------------------------
app.get("/", (req, res) => {
  res.send("✅ Backend server running successfully with AWS SDK v3!");
});

// -------------------------------
// Upload Route
// -------------------------------
app.post("/upload", upload.array("files", 5), async (req, res) => {
  try {
    console.log("Incoming files:", req.files);
    const uploadedFiles = [];

    for (const file of req.files) {
      const s3Key = `incoming/${file.originalname}`;

      const uploadParams = {
        Bucket: BUCKET_NAME,
        Key: s3Key,
        Body: fs.createReadStream(file.path),
      };

      await s3.send(new PutObjectCommand(uploadParams));

      console.log(`✅ Uploaded ${file.originalname} → s3://${BUCKET_NAME}/${s3Key}`);
      uploadedFiles.push(s3Key);

      // Clean up temp file
      fs.unlinkSync(file.path);
    }

    res.json({
      message: "✅ Files uploaded to S3 (SDK v3). Pipeline will process them soon.",
      files: uploadedFiles,
    });
  } catch (err) {
    console.error("❌ Upload failed:", err);
    res.status(500).send({ error: "Upload failed" });
  }
});

// -------------------------------
// Download Route
// -------------------------------
app.get("/download", async (req, res) => {
  try {
    const params = { Bucket: BUCKET_NAME, Key: "output/merged_customers.csv" };
    const head = await s3.send(new HeadObjectCommand(params));

    res.attachment("merged_customers.csv");
    const data = await s3.send(new GetObjectCommand(params));
    data.Body.pipe(res);
  } catch (err) {
    console.error("❌ File not found:", err);
    res.status(404).send({ error: "Merged file not available yet." });
  }
});

// -------------------------------
// Status Route
// -------------------------------
app.get("/status", async (req, res) => {
  const params = { Bucket: BUCKET_NAME, Key: "output/merged_customers.csv" };

  try {
    const head = await s3.send(new HeadObjectCommand(params));
    res.json({
      status: "✅ Ready",
      size: head.ContentLength,
      lastModified: head.LastModified,
    });
  } catch (err) {
    if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) {
      res.json({
        status: "⏳ Processing",
        message: "Merged file not available yet.",
      });
    } else {
      console.error("❌ Status check failed:", err);
      res.status(500).json({ status: "❌ Error", message: err.message });
    }
  }
});

// -------------------------------
// Database Routes
// -------------------------------

// Get all merged data
app.get("/merged", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM merged_customers LIMIT 100;");
    res.json(result.rows);
  } catch (err) {
    console.error("❌ DB error details:", err.message);

    res.status(500).json({ error: "Database error" });
  }
});

// ===============================
// 1️⃣ Fetch 100 Customers
// ===============================
app.get("/customers", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        customer_id, name, email, city, state, country, age, gender, income, customer_segment
      FROM merged_customers
      LIMIT 100;
    `);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});


// ===============================
// 2️⃣ Transaction Summary
// ===============================
app.get("/transactions/summary", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        COUNT(transaction_id_x) AS total_transactions,
        SUM(COALESCE(amount, 0)) AS total_amount,
        SUM(CASE WHEN fraud_flag = '1' THEN 1 ELSE 0 END) AS fraudulent_transactions
      FROM merged_customers;
    `);
    res.json(result.rows[0]);
  } catch (err) {
    console.error("❌ SQL error in /transactions/summary:", err.message);
    res.status(500).json({ error: err.message });
  }
});




// ===============================
// 3️⃣ Transactions by Type
// ===============================
app.get("/transactions/by-type", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        transaction_type,
        COUNT(*) AS total,
        SUM(COALESCE(amount, 0)) AS total_value
      FROM merged_customers
      GROUP BY transaction_type
      ORDER BY total DESC;
    `);
    res.json(result.rows);
  } catch (err) {
    console.error("❌ SQL error in /transactions/by-type:", err.message);
    res.status(500).json({ error: err.message });
  }
});



// ===============================
// 4️⃣ Transactions by Merchant Category
// ===============================
app.get("/transactions/by-category", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        merchant_category, 
        SUM(COALESCE(amount, 0)) AS total_spent
      FROM merged_customers
      GROUP BY merchant_category
      ORDER BY total_spent DESC
      LIMIT 10;
    `);
    res.json(result.rows);
  } catch (err) {
    console.error("❌ SQL error in /transactions/by-category:", err.message);
    res.status(500).json({ error: err.message });
  }
});



// ===============================
// 5️⃣ Fraud Analysis by Day of Week
// ===============================
app.get("/fraud/analysis", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        day_of_week,
        COUNT(*) AS total_txn,
        SUM(CASE WHEN fraud_flag = '1' THEN 1 ELSE 0 END) AS fraud_txn,
        ROUND(
          100.0 * SUM(CASE WHEN fraud_flag = '1' THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0),
          2
        ) AS fraud_rate_percent
      FROM merged_customers
      GROUP BY day_of_week
      ORDER BY day_of_week;
    `);
    res.json(result.rows);
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: err.message });
  }
});


// ===============================
// 6️⃣ Credit Utilization per Customer

app.get("/credit/usage", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        customer_id,
        ROUND(
          SUM(COALESCE(NULLIF(TRIM(payments), ''), '0')::numeric)
          / NULLIF(SUM(COALESCE(NULLIF(TRIM(credit_limit), ''), '0')::numeric), 0)
          * 100, 2
        ) AS credit_utilization_percent,
        SUM(COALESCE(NULLIF(TRIM(purchases), ''), '0')::numeric) AS total_purchases
      FROM merged_customers
      GROUP BY customer_id
      ORDER BY credit_utilization_percent DESC
      LIMIT 10;
    `);
    res.json(result.rows);
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: err.message });
  }
});



// ===============================
// 7️⃣ Top Product Categories
// ===============================
app.get("/purchases/top-products", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        product_category,
        COUNT(*) AS total_transactions,
        SUM(COALESCE(amount, '0')::numeric) AS total_amount
      FROM merged_customers
      GROUP BY product_category
      ORDER BY total_transactions DESC
      LIMIT 10;
    `);
    res.json(result.rows);
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: err.message });
  }
});


// ===============================
// 8️⃣ Demographics (Gender-Based)
// ===============================
app.get("/customers/demographics", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        gender,
        AVG(CASE WHEN age::text ~ '^[0-9.]+$' THEN age::numeric ELSE 0 END) AS avg_age,
        AVG(CASE WHEN income::text ~ '^[0-9.]+$' THEN income::numeric ELSE 0 END) AS avg_income,
        AVG(CASE WHEN amount::text ~ '^[0-9.]+$' THEN amount::numeric ELSE 0 END) AS avg_transaction_amount
      FROM merged_customers
      GROUP BY gender;
    `);
    res.json(result.rows);
  } catch (err) {
    console.error("❌ SQL error in /customers/demographics:", err.message);
    res.status(500).json({ error: err.message });
  }
});





// ===============================
// 9️⃣ Hourly Behavior
// ===============================
app.get("/behavior/by-hour", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        hour_of_day,
        COUNT(*) AS total_transactions,
        SUM(COALESCE(amount, 0)) AS total_amount
      FROM merged_customers
      GROUP BY hour_of_day
      ORDER BY hour_of_day;
    `);
    res.json(result.rows);
  } catch (err) {
    console.error("❌ SQL error in /behavior/by-hour:", err.message);
    res.status(500).json({ error: err.message });
  }
});



// ===============================
// 🔟 Single Customer Details
// ===============================
app.get("/customer/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(`
      SELECT *
      FROM merged_customers
      WHERE customer_id = $1;
    `, [id]);
    res.json(result.rows[0]);
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------
// Start Server
// -------------------------------
app.listen(2121, () => console.log("🚀 Server running on port 2121 (AWS SDK v3)"));
