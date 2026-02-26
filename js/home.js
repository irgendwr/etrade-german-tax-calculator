import Decimal from './decimal/decimal.js';

let file = document.getElementById('file');
let submit = document.getElementById('submit');
let ordersInput = document.getElementById('orders');
let orders = [];

function updateFilename() {
	let fileName = file.files[0]?.name ?? "";
	document.getElementById('file-name').textContent = fileName;
}

file.addEventListener('change', updateFilename);
window.addEventListener('load', updateFilename);

submit.addEventListener('click', () => {
	updateFilename();

	document.getElementById('result').style.display = 'none';
	document.getElementById('error').style.display = 'none';
	document.getElementById('loading').style.display = 'block';

	if (!file.files[0]) {
		showError("Missing *.XLSX file");
		return;
	}

	if (!ordersInput.value) {
		showError("Missing orders.json");
		return;
	}

	try {
		orders = JSON.parse(ordersInput.value).data.pse.list;
		// only look at completed orders
		orders = orders.filter(order => order.status === "Settled")
	} catch(error) {
		showError("Invalid orders.json: " + error);
		return;
	}

	readXlsxFile(file.files[0], {
		parseNumber: (str) => new Decimal(str)
	}).then(rows => {
		let data = parseRows(rows);
		return performCalculations(data);
	}, error => {
		showError(error.message);
	}).then(data => {
		console.log(data);
		console.log(orders);

		showData(data);
	});
});

async function performCalculations(data) {
	// fetch conversion rates
	const request = new Request("https://api.frankfurter.dev/v1/2000-01-01..?base=USD&symbols=EUR");

	const response = await fetch(request);
	let {rates} = await response.json();

	let getRate = (date) => {
		for (let offsetDays = 0; offsetDays < 30; offsetDays++) {
			let rate = rates[dateStringISO(date, offsetDays)];
			if (rate) {
				return rate.EUR;
			}
		}

		console.warn("Unable to find exchange rate for", dateStringISO(date, 0));
	};

	let processItem = (item) => {
		item.rateStart = getRate(item.dateVest ?? item.dateBuy);
		item.rateEnd = getRate(item.dateSell);

		item.tradeFinalCosts = Decimal.sum(item.commissionFee, item.secFee, item.disbursementFee)
		item.tradeFinalCostsEUR = Decimal.mul(item.tradeFinalCosts, item.rateEnd);

		item.totalProceedsEUR = Decimal.mul(item.totalProceeds, item.rateEnd);

		item.adjustedCostBasisEUR = Decimal.mul(item.adjustedCostBasis, item.rateStart);

		item.tradeFinalCapitalGainEUR = Decimal.sub(item.totalProceedsEUR, item.tradeFinalCostsEUR).sub(item.adjustedCostBasisEUR);
	};
	
	data.espp.forEach(processItem);
	data.rsu.forEach(processItem);

	return data;
}

function showData(data) {
	document.getElementById('loading').style.display = 'none';
	document.getElementById('result').style.display = 'block';

	let esppTable = document.getElementById('result-table-espp');
	esppTable.replaceChildren();

	data.espp.forEach(espp => {
		let tr = document.createElement("tr");
		esppTable.appendChild(tr);

		[
			numberString(espp.quantity),
			dateString(espp.dateBuy),
			numberString(espp.rateStart), // USD-EUR rate for ¹
			dateString(espp.dateSell),
			numberString(espp.rateEnd), // USD-EUR rate for ²
			dollarString(espp.commissionFee), // Commission
			dollarString(espp.secFee), // SEC Fee
			dollarString(espp.disbursementFee), // Disbursement Fee
			euroString(espp.tradeFinalCostsEUR), // Veräußerungskosten
			dollarString(espp.totalProceeds),
			euroString(espp.totalProceedsEUR), // Veräußerungserlös
			dollarString(espp.adjustedCostBasis),
			euroString(espp.adjustedCostBasisEUR), // Anschaffungskosten
			euroString(espp.tradeFinalCapitalGainEUR), // Veräußerungsgewinn
		].forEach(dataItem => {
			let td = document.createElement("td");
			td.innerText = dataItem;
			tr.appendChild(td);
		});
	});

	let rsuTable = document.getElementById('result-table-rsu');
	rsuTable.replaceChildren();

	data.rsu.forEach(rsu => {
		let tr = document.createElement("tr");
		rsuTable.appendChild(tr);

		[
			rsu.grantNumber,
			numberString(rsu.quantity),
			dateString(rsu.dateVest),
			numberString(rsu.rateStart), // USD-EUR rate for ¹
			dateString(rsu.dateSell),
			numberString(rsu.rateEnd), // USD-EUR rate for ²
			dollarString(rsu.commissionFee), // Commission
			dollarString(rsu.secFee), // SEC Fee
			dollarString(rsu.disbursementFee), // Disbursement Fee
			euroString(rsu.tradeFinalCostsEUR), // Veräußerungskosten
			dollarString(rsu.totalProceeds),
			euroString(rsu.totalProceedsEUR), // Veräußerungserlös
			dollarString(rsu.adjustedCostBasis),
			euroString(rsu.adjustedCostBasisEUR), // Berücksichtigte Einünfte
			euroString(rsu.tradeFinalCapitalGainEUR), // Veräußerungsgewinn
		].forEach(dataItem => {
			let td = document.createElement("td");
			td.innerText = dataItem;
			tr.appendChild(td);
		});
	});

	let totalTable = document.getElementById('result-table-total');
	totalTable.replaceChildren();

	let tr = document.createElement("tr");
	totalTable.appendChild(tr);

	let esppTotal = Decimal.sum(...data.espp.map(v => v.tradeFinalCapitalGainEUR));
	let rsuTotal = Decimal.sum(...data.rsu.map(v => v.tradeFinalCapitalGainEUR));
	let total = Decimal.sum(esppTotal, rsuTotal);
	let loss = Decimal.sum(0, ...[esppTotal, rsuTotal].filter(v => v < 0));
	let gains = Decimal.sum(0, ...[esppTotal, rsuTotal].filter(v => v >= 0));

	[
		euroString(esppTotal), // espp
		euroString(rsuTotal), // rsu
		euroString(total), // sum
		euroString(gains), // gains
		euroString(loss), // loss
	].forEach(dataItem => {
		let td = document.createElement("td");
		td.innerText = dataItem;
		tr.appendChild(td);
	});
}

function parseRows(rows) {
	if (rows.length < 3) {
		showError("unable to parse data: not enough rows");
		return null;
	}

	// first row contains the headers
	let headers = rows.shift();

	let espp = [];
	let rsu = [];
	let errors = [];

	rows.forEach(row => {
		let type = row[indexOf("Record Type", headers)];
		if (type === "Summary") {
			// ignore summary
			return;
		} else if (type !== "Sell") {
			console.warn("unhandled record type:", type, "(only 'Sell' is supported)");
			return;
		}

		let plan = row[indexOf("Plan Type", headers)];

		if (plan === "ESPP") {
			espp.push(parseESPP(row, headers));
		} else if (plan === "RS") {
			rsu.push(parseRSU(row, headers));
		} else if (plan !== null) {
			console.warn("unknown plan type:", plan);
		}
	});

	// consolidate transactions of the same trade
	let rsuGroupedByTrade = Map.groupBy(rsu, ({tradeId}) => tradeId);
	let rsuConsolidated = rsuGroupedByTrade.values().map(transactions => {
		let result = transactions[0];
		if (transactions.length === 1) {
			return result;
		}

		if (transactions.every(t => t.dateSell === result.dateSell) === false) {
			// FIXME: not sure how this case should be handled
			console.warn("transactions of a common trade spanning differnet days with id:", result.tradeId, transactions);
			errors += `There is a trade (id: ${result.tradeId}) spanning differnet days, which might result in wrong results due to a difference in currency exchange rates.`;
		}

		let sumFields = ["quantity", "totalProceeds", "adjustedCostBasis"];
		sumFields.forEach(key => {
			result[key] = Decimal.sum(...transactions.map(t => t[key]));
		});

		return result;
	});

	let data = {
		espp: espp,
		rsu: rsuConsolidated.toArray(),
		errors: errors
	};

	
	// TODO: if something breaks assumptions, show a warning (i.e. multiple transactions of the same order on different dates, non FIFO)

	return data;
}

function parseESPP(row, headers) {
	let data = {
		dateBuy: row[indexOf("Purchase Date", headers)],
		...parseCommon(row, headers)
	};

	return data;
}

function parseRSU(row, headers) {
	let data = {
		grantNumber: row[indexOf("Grant Number", headers)],
		dateVest: row[indexOf("Vest Date", headers)],
		...parseCommon(row, headers)
	};

	return data;
}

function parseCommon(row, headers) {
	let tradeId = row[indexOf("Order Number", headers)].toNumber();
	return {
		quantity: row[indexOf("Quantity", headers)],
		dateSell: row[indexOf("Date Sold", headers)],
		totalProceeds: row[indexOf("Total Proceeds", headers)],
		adjustedCostBasis: row[indexOf("Adjusted Cost Basis", headers)],
		tradeId: tradeId,
		...getOrderData(tradeId)
	};
}

function getOrderData(id) {
	let order = orders.find(order => order.tradeId === id);
	if (order === undefined) {
		console.warn("unable to find order data for trade ID:", id);
		return {};
	}

	return {
		commissionFee: order.commissionFee,
		secFee: order.secFee,
		disbursementFee: order.specialHandlingFee,
	};
}

function dateString(str) {
	const date = new Date(str);
	return date.toLocaleDateString(undefined, {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	});
}

function dateStringISO(str, daysOffset) {
	let date = new Date(str);
	if (daysOffset != 0) {
		date = new Date(date.getTime() - (daysOffset * 24 * 60 * 60 * 1000));
	}
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

function dollarString(value) {
	return new Decimal(value).toNumber().toLocaleString(undefined, {
		maximumFractionDigits: 2,
		// roundingMode ?
		style: "currency",
		currency: "USD"
	});
}

function euroString(value) {
	return new Decimal(value).toNumber().toLocaleString(undefined, {
		maximumFractionDigits: 2,
		// roundingMode ?
		style: "currency",
		currency: "EUR"
	});
}

function numberString(value) {
	return value.toLocaleString(undefined, {
		maximumFractionDigits: 10
	});
}

function indexOf(title, headers) {
	return headers.findIndex(value => value === title);
}

function showError(error) {
	console.error(error);
	document.getElementById('error').innerText = error;
	document.getElementById('error').style.display = 'block';
	document.getElementById('loading').style.display = 'none';
}
