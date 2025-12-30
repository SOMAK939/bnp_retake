const BASE_URL = "http://localhost:2121";

// Utility: Fetch + error handling
async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}`);
  return res.json();
}

window.onload = async () => {
  await renderTransactionSummary();
  await renderTransactionsByType();
  await renderTopCategories();
  await renderFraudAnalysis();
  await renderCreditUsage();
  await renderTopProducts();
  await renderDemographics();
  await renderHourlyBehavior();
};

// 1️⃣ Transaction Summary
async function renderTransactionSummary() {
  const data = await fetchJSON(`${BASE_URL}/transactions/summary`);
  document.getElementById("summary").innerHTML = `
    <h3>📊 Transaction Summary</h3>
    <strong>Total Transactions:</strong> ${data.total_transactions}<br>
    <strong>Total Amount:</strong> ₹${Number(data.total_amount).toLocaleString()}<br>
    <strong>Fraudulent Transactions:</strong> ${data.fraudulent_transactions}
  `;
}

// 2️⃣ Transactions by Type
async function renderTransactionsByType() {
  const data = await fetchJSON(`${BASE_URL}/transactions/by-type`);
  new Chart(document.getElementById("txnTypeChart"), {
    type: "bar",
    data: {
      labels: data.map(d => d.transaction_type),
      datasets: [{
        label: "Total Transaction Value (₹)",
        data: data.map(d => d.total_value),
        backgroundColor: "#36a2eb"
      }]
    },
    options: {
      responsive: true,
      plugins: {
        title: { display: true, text: "Transactions by Type" },
        tooltip: { mode: "index", intersect: false }
      },
      scales: {
        x: { title: { display: true, text: "Transaction Type" } },
        y: { title: { display: true, text: "Total Value (₹)" }, beginAtZero: true }
      }
    }
  });
}

// 3️⃣ Top Merchant Categories
async function renderTopCategories() {
  const data = await fetchJSON(`${BASE_URL}/transactions/by-category`);
  new Chart(document.getElementById("categoryChart"), {
    type: "bar",
    data: {
      labels: data.map(d => d.merchant_category),
      datasets: [{
        label: "Total Spent (₹)",
        data: data.map(d => d.total_spent),
        backgroundColor: "#4caf50"
      }]
    },
    options: {
      responsive: true,
      plugins: { title: { display: true, text: "Top Merchant Categories" } },
      scales: {
        x: { title: { display: true, text: "Merchant Category" } },
        y: { title: { display: true, text: "Total Spent (₹)" }, beginAtZero: true }
      }
    }
  });
}

// 4️⃣ Fraud Analysis by Day of Week
async function renderFraudAnalysis() {
  const data = await fetchJSON(`${BASE_URL}/fraud/analysis`);
  new Chart(document.getElementById("fraudChart"), {
    type: "line",
    data: {
      labels: data.map(d => d.day_of_week),
      datasets: [{
        label: "Fraud Rate (%)",
        data: data.map(d => d.fraud_rate_percent),
        borderColor: "#ff6384",
        backgroundColor: "rgba(255,99,132,0.2)",
        tension: 0.3,
        fill: true
      }]
    },
    options: {
      responsive: true,
      plugins: { title: { display: true, text: "Fraud Rate by Day of Week" } },
      scales: {
        x: { title: { display: true, text: "Day of Week" } },
        y: { title: { display: true, text: "Fraud Rate (%)" }, beginAtZero: true }
      }
    }
  });
}

// 5️⃣ Credit Utilization
async function renderCreditUsage() {
  const data = await fetchJSON(`${BASE_URL}/credit/usage`);
  new Chart(document.getElementById("creditChart"), {
    type: "bar",
    data: {
      labels: data.map(d => d.customer_id),
      datasets: [{
        label: "Credit Utilization (%)",
        data: data.map(d => d.credit_utilization_percent),
        backgroundColor: "#ffcd56"
      }]
    },
    options: {
      responsive: true,
      plugins: { title: { display: true, text: "Top 10 Customers by Credit Utilization" } },
      scales: {
        x: { title: { display: true, text: "Customer ID" } },
        y: { title: { display: true, text: "Utilization (%)" }, beginAtZero: true }
      }
    }
  });
}

// 6️⃣ Top Product Categories
async function renderTopProducts() {
  const data = await fetchJSON(`${BASE_URL}/purchases/top-products`);
  new Chart(document.getElementById("productChart"), {
    type: "bar",
    data: {
      labels: data.map(d => d.product_category),
      datasets: [{
        label: "Total Transactions",
        data: data.map(d => d.total_transactions),
        backgroundColor: "#9966ff"
      }]
    },
    options: {
      responsive: true,
      plugins: { title: { display: true, text: "Top Product Categories" } },
      scales: {
        x: { title: { display: true, text: "Product Category" } },
        y: { title: { display: true, text: "Number of Transactions" }, beginAtZero: true }
      }
    }
  });
}

// 7️⃣ Demographics (Gender-Based)
async function renderDemographics() {
  const data = await fetchJSON(`${BASE_URL}/customers/demographics`);
  new Chart(document.getElementById("demographicsChart"), {
    type: "bar",
    data: {
      labels: data.map(d => d.gender || "Unknown"),
      datasets: [
        { label: "Avg Age", data: data.map(d => d.avg_age), backgroundColor: "#36a2eb" },
        { label: "Avg Income", data: data.map(d => d.avg_income), backgroundColor: "#4bc0c0" },
        { label: "Avg Transaction Amount", data: data.map(d => d.avg_transaction_amount), backgroundColor: "#ff6384" }
      ]
    },
    options: {
      responsive: true,
      plugins: { title: { display: true, text: "Customer Demographics by Gender" } },
      scales: {
        x: { title: { display: true, text: "Gender" } },
        y: { title: { display: true, text: "Average Value" }, beginAtZero: true }
      }
    }
  });
}

// 8️⃣ Hourly Behavior
async function renderHourlyBehavior() {
  const data = await fetchJSON(`${BASE_URL}/behavior/by-hour`);
  new Chart(document.getElementById("hourChart"), {
    type: "line",
    data: {
      labels: data.map(d => d.hour_of_day),
      datasets: [{
        label: "Total Transactions",
        data: data.map(d => d.total_transactions),
        borderColor: "#2a5298",
        backgroundColor: "rgba(42,82,152,0.2)",
        tension: 0.4,
        fill: true
      }]
    },
    options: {
      responsive: true,
      plugins: { title: { display: true, text: "Customer Activity by Hour of Day" } },
      scales: {
        x: { title: { display: true, text: "Hour of Day (0–23)" } },
        y: { title: { display: true, text: "Number of Transactions" }, beginAtZero: true }
      }
    }
  });
}
