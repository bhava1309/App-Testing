#!/bin/bash
# PawPal Appium Test Suite Setup Script

echo "🐾 Setting up Appium Test Environment..."
cd "$(dirname "$0")"

# Install node dependencies
echo "📦 Installing npm dependencies..."
npm install

# Check if Appium driver is already installed
echo "🤖 Checking and installing Appium UiAutomator2 driver..."
npx appium driver list | grep -q "uiautomator2"

if [ $? -eq 0 ]; then
  echo "  ✅ UiAutomator2 driver is already installed."
else
  echo "  📥 Installing UiAutomator2 driver..."
  npx appium driver install uiautomator2
fi

echo "🎉 Setup complete! You can now run the Appium tests using 'npm test'."
