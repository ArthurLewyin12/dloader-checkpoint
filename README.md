# DLoader: Migration of Data from SQL to NoSQL Databases

This is my checkpoint about moving data from a SQL database to a NoSQL database with DLoader. The answers follow the steps of the brief. In the `example/` folder, I also made a small migration that really runs, to show my migration plan in practice.

## Files

- `README.md`: the answers to the checkpoint
- `example/schema.sql`: the source SQL database of my plan (Oracle syntax)
- `example/data/`: rows exported from the 4 SQL tables, in JSON
- `example/migrate.js`: a DLoader-style pipeline in Node.js (extract, transform, map, verify, load)
- `example/output/`: the MongoDB documents it produces

To run it (Node 20+, no package needed):

```bash
node example/migrate.js
```

# 1. Introduction to Data Migration

## What is data migration, and why is it important?

Data migration is moving data from one system to another: another database, another format or another server. The data has to arrive complete and correct, and the application must keep working.

It's important because:

- the needs of an application change. A database chosen 10 years ago can become too slow, too expensive or too rigid
- new features sometimes need another kind of database (flexible documents, huge volumes, many servers)
- the data is the most valuable part of an application. A bad migration can lose or corrupt it, and that's much harder to fix than a bug in the code

## Key differences between SQL and NoSQL

- **Structure**: SQL stores data in tables with rows and columns. NoSQL stores documents (MongoDB), key-value pairs (Redis), wide columns (Cassandra) or graphs (Neo4j)
- **Schema**: SQL has a fixed schema, defined before inserting data. NoSQL is flexible: two documents of the same collection can have different fields
- **Relations**: SQL splits data into many tables and joins them back with `JOIN`. NoSQL often puts related data together in one document (embedding), so there are fewer or no joins
- **Scaling**: SQL usually scales vertically (a bigger server). NoSQL is made to scale horizontally (more servers, data split between them)
- **Transactions**: SQL has full ACID transactions. NoSQL databases often favour availability and speed, with weaker or more limited consistency (MongoDB has had multi-document transactions since version 4.0, but they are not the normal way to work)
- **Query language**: SQL is a standard language. Each NoSQL database has its own API (MongoDB uses `find()` and aggregation pipelines)

# 2. Overview of DLoader

## What is DLoader, and what role does it play?

DLoader is a migration framework from a research paper published in 2023 (Springer, "DLoader: Migration of Data from SQL to NoSQL Databases"). It moves data from a relational database (MySQL) to NoSQL databases (MongoDB and Cassandra).

Its role is to automate the 3 parts of a migration that are usually done by hand:

- **extract** the data from the MySQL tables
- **preprocess** it: transformations and standardization of the values
- **map** the columns of the SQL tables to the fields of the NoSQL store

It's not a commercial product with an installer. It's an approach, described in the paper, that can be implemented. That's what I did on a small scale in `example/migrate.js`.

## Main features

- **Many targets**: the same extracted data can go to MongoDB (documents) or to Cassandra (wide columns)
- **Automatic extraction**: reads the tables and their rows from MySQL
- **Preprocessing**: cleans and standardizes the data before loading it (formats, types, missing values)
- **Column-to-field mapping**: each table column gets a place in the NoSQL model
- **Comparison of the targets**: the paper compares MongoDB and Cassandra after the migration, which helps choose the right NoSQL database for the data

# 3. Migration Process

## The steps with DLoader

1. **Analyze the source**: list the tables, columns, types, keys and relations. Count the rows
2. **Study the queries of the application**: how is the data read? This decides the NoSQL model
3. **Design the target model**: which tables become collections, which ones are embedded, which ones stay as references
4. **Extract** the data from SQL (DLoader reads it from MySQL)
5. **Transform**: change types, clean the values, rename the fields (DLoader's preprocessing)
6. **Map and load** the documents into the NoSQL database
7. **Verify**: compare the counts, the totals and some sample records between the 2 databases
8. **Switch** the application to the new database, and keep the old one in read-only for some time in case of a rollback

## Common challenges and how to address them

- **Relations and joins**: NoSQL has no `JOIN`. Fix: embed the data that is always read together, and use references for the rest
- **Different types**: `DECIMAL`, `DATE` or `BOOLEAN` don't exist the same way everywhere. Fix: decide the conversion of every type before starting (for example money in integer cents)
- **Dirty data**: spaces, mixed case, duplicates, NULLs. Fix: clean during the transformation, and log the rows that can't be fixed instead of silently dropping them
- **Big volumes**: millions of rows can't be loaded in one go. Fix: migrate in batches, and make the process able to resume after a failure
- **Downtime**: the application can't stop for hours. Fix: a first full copy, then sync only the changes, then a short switch
- **Lost constraints**: `UNIQUE`, `CHECK` and foreign keys don't move by themselves. Fix: recreate them with unique indexes and schema validation in MongoDB, and in the application code

# 4. Data Transformation

## How DLoader handles it

In DLoader, the transformation happens in the preprocessing step, between the extraction and the loading. The values are transformed and standardized, then the mapping step decides where each column goes in the NoSQL model. So the data is already clean when it arrives in MongoDB or Cassandra.

## Examples of transformations

All of these are in `example/migrate.js`:

- **Normalize the text**: `"  Awa Kone "` becomes `"Awa Kone"`, and `"Awa.Kone@Mail.com"` becomes `"awa.kone@mail.com"`
- **Convert the types**: the SQL timestamp `"2026-06-01 10:00:00"` becomes an ISO date, and the decimal `"12.50"` becomes `1250` cents (an integer, so no rounding problems)
- **Remove the NULLs**: a `NULL` city becomes a missing field, not `city: null`. That's normal in a document database
- **Rename the fields**: `FULL_NAME` (SQL convention) becomes `fullName` (JavaScript convention)
- **Merge tables into one document**: the `order_items` rows are embedded inside their order:

```json
{
  "legacyId": 100,
  "customerId": 1,
  "status": "paid",
  "orderedAt": "2026-06-01T10:00:00.000Z",
  "items": [
    { "productId": 10, "name": "Keyboard", "quantity": 1, "unitPriceCents": 2500 },
    { "productId": 11, "name": "Mouse", "quantity": 2, "unitPriceCents": 1250 }
  ],
  "totalCents": 5000
}
```

- **Keep the old id**: each document keeps `legacyId`, the old SQL primary key. It helps the verification and any link with systems that still use the old ids
- **Compute values once**: `totalCents` is computed during the migration, so the application doesn't recalculate it at each read

# 5. Performance Considerations

## What to consider

- **Volume of data**: the number of rows decides if the migration takes minutes or days
- **Batch size**: inserting one document at a time is very slow. Batches of a few thousand documents (`insertMany`) are much faster
- **Indexes**: creating the indexes after the load is faster than updating them at every insert
- **Load on the source**: a big extraction can slow down the SQL database that is still used in production. Run it at quiet hours, or on a replica
- **Network**: if the 2 databases are far apart, the transfer can be the slowest part
- **Document size**: embedding too much (for example all the orders inside the customer) makes huge documents. MongoDB has a 16 MB limit per document

## How DLoader optimizes the process

The paper describes DLoader as an automated pipeline, so the migration doesn't depend on manual scripts written table by table. The performance comes from the way the pipeline is built:

- the data is preprocessed **before** loading, so the target database only receives clean data ready to insert, with no second pass
- the mapping is designed for the target. In MongoDB, embedding the related rows avoids joins later, so the reads after the migration are faster
- the same extraction can feed MongoDB or Cassandra, and the paper compares the 2 results to choose the best target

In my own implementation, I would also load in batches, create the indexes at the end, and read the source table by table with pagination, so the memory use stays low.

# 6. Consistency and Integrity

## How DLoader ensures consistency

- the preprocessing standardizes the values, so the same kind of data always has the same format in the target
- the mapping is defined once for each table, so every row of a table is converted the same way
- the relations are rebuilt with the mapping (embedding or references), so they are not lost when the foreign keys disappear

## Strategies to verify the migrated data

- **Count the records**: number of rows in SQL = number of documents (or of embedded items) in MongoDB
- **Compare totals**: for example the sum of all the orders must be the same before and after
- **Check the uniqueness**: no duplicate emails after the migration, protected by a unique index
- **Sample records**: compare some records field by field between the 2 databases
- **Validate the schema**: MongoDB's `$jsonSchema` validation refuses documents with missing or wrongly typed fields
- **Test the application**: run the application's tests on the new database before the switch

My `migrate.js` does the first checks automatically, and it doesn't write anything if one of them fails:

```
OK   customers count: SQL 2 / MongoDB 2
OK   products count: SQL 3 / MongoDB 3
OK   orders count: SQL 3 / MongoDB 3
OK   order items count: SQL 4 / MongoDB 4
OK   total amount (cents): SQL 26250 / MongoDB 26250
OK   unique emails: SQL 2 / MongoDB 2
Documents written to example/output/
```

# 7. Practical Application

## The hypothetical SQL database

A small online shop with 4 tables (`example/schema.sql`):

- customers (**id**, full_name, email, city, created_at)
- products (**id**, name, price)
- orders (**id**, #customer_id, status, ordered_at)
- order_items (**#order_id**, **#product_id**, quantity, unit_price)

## The target MongoDB model

How the application uses the data:

- an order is always shown with all its items
- a customer has many orders, and the number keeps growing
- products are read on their own in the catalogue

So:

- **customers** collection: one document per customer. The orders are **not** embedded, because there would be more and more of them and the document would grow forever
- **products** collection: one document per product
- **orders** collection: one document per order, with the **items embedded**, a `customerId` reference to the customer, and `totalCents`
- each item keeps a **copy of the product name and of the price paid**. That's on purpose: in the data, order 101 paid the screen 175.00 while the catalogue now says 180.00. An order must keep the price of the day

## The steps to implement it

1. Freeze the model above and write the mapping of every column (`FULL_NAME` -> `fullName`, `PRICE` -> `priceCents`, etc.)
2. Export the 4 tables (here in JSON, in `example/data/`)
3. Run the pipeline: extract, transform, map (`node example/migrate.js`)
4. Check the verification report. If one check fails, fix and run again, nothing is written
5. Load the documents into MongoDB: `mongoimport --db shop --collection orders --jsonArray --file example/output/orders.json` (and the same for the other collections)
6. Create the indexes after the load: unique on `customers.email`, and on `orders.customerId`
7. Point the application to MongoDB and keep the SQL database in read-only for a few weeks, in case a rollback is needed

# 8. Case Studies and Examples

- **Netflix (Oracle to Cassandra)**: around 2010, while moving from its own data center to AWS, Netflix moved a large part of its data from an Oracle database to Cassandra. Its traffic was growing very fast, and it needed a database spread over many servers and regions, that keeps working when a server fails
- **MongoDB Relational Migrator**: MongoDB now has its own free tool to migrate from Oracle, SQL Server, MySQL or PostgreSQL to MongoDB. It follows the same idea as DLoader: analyze the SQL schema, design the mapping (embed or reference), then migrate the data
- **The Guardian (MongoDB to PostgreSQL)**: a case in the other direction. In 2018, The Guardian moved its content management data from MongoDB to PostgreSQL, mostly for operational reasons around running and hosting the database

## Lessons learned

- NoSQL is a good choice when the volume and the traffic are huge, or when the data doesn't fit well in tables. It's not better in every case
- the model must be designed around how the application reads the data, not by copying the tables one to one
- a migration is a project in itself: plan it, test it, verify it, and keep a way back
- sometimes the right decision is to stay on SQL, or even to come back to it, like The Guardian

# 9. Conclusion

## Advantages of migrating from SQL to NoSQL

- flexible schema: adding a field doesn't need a migration of the whole table
- horizontal scaling for very large volumes and traffic
- faster reads when the data read together is stored together (no joins)
- documents that look like the objects of the code (JSON in JavaScript)

## Disadvantages

- the joins and the constraints of SQL are lost, so the integrity depends more on the application
- duplicated data (like the product name in each order) must be updated carefully
- transactions on many documents are more limited
- the migration itself costs time and has risks: lost data, downtime, bugs

## When would I recommend DLoader?

- when the source is a relational database like MySQL, and the target is MongoDB or Cassandra
- when the database has many tables and rows, so writing a script for each table by hand would take too long and make mistakes
- when the team doesn't know yet which NoSQL database to choose, because DLoader can migrate to both and compare them

I would not use it when the database is small (a simple script is enough), or when the application really needs strong transactions and many joins. In that case, staying on SQL is the better choice.
