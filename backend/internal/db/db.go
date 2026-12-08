package db

import (
	"context"
	"errors"
	"log"
	"os"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

var (
	client   *mongo.Client
	database *mongo.Database
)

// Get returns the initialized MongoDB database.
func Get() *mongo.Database {
	return database
}

// Connect initializes the MongoDB client and creates required indexes.
func Connect() error {
	if database != nil {
		return nil
	}
	uri := os.Getenv("MONGODB_URI")
	if uri == "" {
		uri = os.Getenv("MONGO_URI")
	}
	if uri == "" {
		return errors.New("missing MONGODB_URI environment variable")
	}

	dbName := os.Getenv("MONGODB_DB_NAME")
	if dbName == "" {
		dbName = "rosetta"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	var err error
	client, err = mongo.Connect(options.Client().ApplyURI(uri).SetMaxPoolSize(50))
	if err != nil {
		return err
	}
	if err := client.Ping(ctx, nil); err != nil {
		return err
	}
	database = client.Database(dbName)
	ensureIndexes(ctx, database)
	log.Printf("Connected to MongoDB (%s)", dbName)
	return nil
}

func ensureIndexes(ctx context.Context, d *mongo.Database) {
	idx := func(col string, keys bson.D, unique bool) {
		opts := options.Index().SetUnique(unique)
		_, _ = d.Collection(col).Indexes().CreateOne(ctx, mongo.IndexModel{Keys: keys, Options: opts})
	}
	idx("users", bson.D{{Key: "email", Value: 1}}, true)
	idx("problems", bson.D{{Key: "user_id", Value: 1}, {Key: "order", Value: 1}}, false)
	idx("problems", bson.D{{Key: "user_id", Value: 1}, {Key: "deleted", Value: 1}, {Key: "order", Value: 1}}, false)
	idx("problems", bson.D{{Key: "user_id", Value: 1}, {Key: "category", Value: 1}}, false)
	idx("categories", bson.D{{Key: "user_id", Value: 1}}, false)
	idx("subtopics", bson.D{{Key: "user_id", Value: 1}, {Key: "category_id", Value: 1}}, false)
	idx("folders", bson.D{{Key: "user_id", Value: 1}, {Key: "parent_id", Value: 1}}, false)
	idx("file_items", bson.D{{Key: "user_id", Value: 1}, {Key: "folder_id", Value: 1}}, false)
	idx("vault_rows", bson.D{{Key: "user_id", Value: 1}}, false)
	idx("journal_entries", bson.D{{Key: "user_id", Value: 1}, {Key: "date", Value: 1}}, true)
	idx("annual_events", bson.D{{Key: "user_id", Value: 1}, {Key: "month", Value: 1}, {Key: "day", Value: 1}}, false)
	idx("user_ui_state", bson.D{{Key: "user_id", Value: 1}}, true)
	idx("sheet_snapshots", bson.D{{Key: "user_id", Value: 1}}, true)
	idx("rosetta_sections", bson.D{{Key: "slug", Value: 1}}, true)
	idx("rosetta_entries", bson.D{{Key: "section", Value: 1}, {Key: "order", Value: 1}}, false)
}
