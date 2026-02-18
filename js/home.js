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
	} catch(error) {
		showError("Invalid orders.json: " + error);
		return;
	}

	readXlsxFile(file.files[0], {
		dateFormat: 'mm/dd/yyyy',
		parseNumber: (string) => new Decimal(string)
	}).then(rows => {
		document.getElementById('loading').style.display = 'none';
		document.getElementById('result').style.display = 'block';
		document.getElementById('result-data').innerText = JSON.stringify(rows, null, 2);

		console.log(rows);

		let data = parseRows(rows);

		console.log(data);

		let esppTable = document.getElementById('result-table-espp');
		esppTable.replaceChildren();

		data.espp.forEach(espp => {
			let tr = document.createElement("tr");
			esppTable.appendChild(tr);

			[
				espp.quantity,
				espp.dateBuy,
				espp.dateSell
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
				rsu.quantity,
				rsu.dateVest
			].forEach(dataItem => {
				let td = document.createElement("td");
				td.innerText = dataItem;
				tr.appendChild(td);
			});
		});

		console.log(orders);
	}, error => {
		showError(error.message);
	});
});

function parseRows(rows) {
	if (rows.length < 3) {
		showError("unable to parse data: not enough rows");
		return null;
	}

	// first row contains the headers
	let headers = rows.shift();

	let espp = [];
	let rsu = [];

	rows.forEach(row => {
		let type = row[indexOf("Record Type", headers)];
		if (type === "Summary") {
			// ignore summary
		} else if (type !== "Sell") {
			console.warn("unhandled record type:", type, "(only 'Sell' is supported)");
			return;
		}

		let plan = row[indexOf("Plan Type", headers)];

		if (plan === "ESPP") {
			espp.push(parseESPP(row, headers));
		} else if (plan === "RS") {
			rsu.push(parseRSU(row, headers));
		} else {
			console.warn("unknown plan type:", plan);
		}
	});

	let data = {
		espp: espp,
		rsu: rsu
	};

	return data;
}

function parseESPP(row, headers) {
	let data = {
		quantity: row[indexOf("Quantity", headers)],
		dateBuy: row[indexOf("Purchase Date", headers)],
		dateSell: row[indexOf("Date Sold", headers)],
	};

	return data;
}

function parseRSU(row, headers) {
	let data = {
		quantity: row[indexOf("Quantity", headers)],
		dateVest: row[indexOf("Vest Date", headers)],
	};

	return data;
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
